import {
  EFFECTS,
  TOOLS,
  findEffectById,
  getDefaultParamsFor,
  type FfmpegBuildCtx,
  type StudioJobPayload,
} from '../../shared/effects.ts';

export interface FilterBuildInput {
  payload: StudioJobPayload;
  sampleRate?: number;
  inputDuration: number;
  supportsRubberband: boolean;
  isVideoOutput: boolean;
}

export interface FilterBuildResult {
  filters: string[];
  filterComplex: string | null;
  simpleAf: string | null;
  trimStart: number;
  trimEnd: number;
  trimmedInputDuration: number;
  expectedOutputDuration: number;
  hasAudioTail: boolean;
}

export function buildAtempoChain(factor: number): string[] {
  const filters: string[] = [];
  let remaining = factor;
  while (remaining > 2.0 + 1e-6) {
    filters.push('atempo=2.0');
    remaining /= 2.0;
  }
  while (remaining < 0.5 - 1e-6) {
    filters.push('atempo=0.5');
    remaining /= 0.5;
  }
  if (Math.abs(remaining - 1.0) > 1e-4) {
    filters.push(`atempo=${remaining.toFixed(5)}`);
  }
  return filters;
}

function mergeWithDefaults(
  id: string,
  provided: Record<string, number> | undefined
): Record<string, number> {
  const def = findEffectById(id);
  if (!def) return {};
  const defaults = getDefaultParamsFor(def);
  if (!provided) return defaults;
  const merged: Record<string, number> = { ...defaults };
  for (const p of def.params) {
    const v = provided[p.key];
    if (typeof v === 'number' && Number.isFinite(v)) {
      merged[p.key] = Math.max(p.min, Math.min(p.max, v));
    }
  }
  return merged;
}

export function buildFfmpegAudioGraph({
  payload,
  sampleRate = 44100,
  inputDuration,
  supportsRubberband,
  isVideoOutput,
}: FilterBuildInput): FilterBuildResult {
  const sr = Math.max(8000, Math.min(192000, Math.round(sampleRate || 44100)));
  const safeDuration = Math.max(0.1, Number.isFinite(inputDuration) ? inputDuration : 60);

  const trimStart = Math.max(0, Math.min(payload.trim.start, Math.max(0, safeDuration - 0.1)));
  const trimEnd = Math.max(trimStart + 0.05, Math.min(payload.trim.end, safeDuration));
  const trimmedInputDuration = Math.max(0.05, trimEnd - trimStart);
  const needsTrim = trimStart > 0.01 || trimEnd < safeDuration - 0.02;

  const filterDef = EFFECTS.find((e) => e.id === payload.activeFilterId) ?? EFFECTS[0];
  const filterParams = mergeWithDefaults(filterDef.id, payload.filterParams);

  const secondaryFilterDef =
    payload.secondaryFilterId &&
    payload.secondaryFilterId !== 'original' &&
    payload.secondaryFilterId !== filterDef.id
      ? EFFECTS.find((e) => e.id === payload.secondaryFilterId) ?? null
      : null;
  const secondaryFilterParams = secondaryFilterDef
    ? mergeWithDefaults(secondaryFilterDef.id, payload.secondaryFilterParams)
    : null;

  const toolMap = new Map<string, Record<string, number>>();
  for (const t of payload.activeTools) {
    if (TOOLS.some((def) => def.id === t.id)) {
      toolMap.set(t.id, mergeWithDefaults(t.id, t.params));
    }
  }

  // Compute combined playback speed factor (from primary filter, secondary filter, and speed-pitch tool)
  const applyFilterSpeed = (id: string, params: Record<string, number>, cur: number): number => {
    if (id === 'kid-playful') return cur * (params.speed ?? 1.08);
    if (id === 'cinematic') return cur * (params.slow ?? 0.96);
    if (id === 'slow-motion-audio') return cur * (params.speed ?? 0.84);
    return cur;
  };
  let combinedSpeed = applyFilterSpeed(filterDef.id, filterParams, 1);
  if (secondaryFilterDef && secondaryFilterParams) {
    combinedSpeed = applyFilterSpeed(secondaryFilterDef.id, secondaryFilterParams, combinedSpeed);
  }
  const speedToolParams = toolMap.get('tool-speed-pitch');
  if (speedToolParams) {
    combinedSpeed *= speedToolParams.speed ?? 1;
  }
  combinedSpeed = Math.max(0.4, Math.min(2.6, combinedSpeed));

  const ffmpegCtx: FfmpegBuildCtx = {
    sampleRate: sr,
    expectedDuration: trimmedInputDuration / combinedSpeed,
    supportsRubberband,
  };

  const effectRes = filterDef.toFfmpeg(filterParams, ffmpegCtx);
  const secondaryRes =
    secondaryFilterDef && secondaryFilterParams
      ? secondaryFilterDef.toFfmpeg(secondaryFilterParams, ffmpegCtx)
      : null;

  const hasAudioTail =
    !isVideoOutput && (Boolean(effectRes.hasTail) || Boolean(secondaryRes?.hasTail));
  const tailSeconds = hasAudioTail ? 2.5 : 0;
  const expectedSpeedLen = trimmedInputDuration / combinedSpeed;
  const expectedOutputDuration = expectedSpeedLen + tailSeconds;

  const preRobotFilters: string[] = [];
  const postRobotFilters: string[] = [];

  // Normalize audio format before DSP
  preRobotFilters.push(`aformat=sample_fmts=fltp:sample_rates=${sr}:channel_layouts=stereo`);

  // 1. Audio trim (video uses -ss / -t at demuxer level to keep A/V synced)
  if (needsTrim && !isVideoOutput) {
    preRobotFilters.push(`atrim=start=${trimStart.toFixed(3)}:end=${trimEnd.toFixed(3)}`);
    preRobotFilters.push('asetpts=PTS-STARTPTS');
  }

  // 2. Pre-effect stackable tools (Denoise -> Clean)
  for (const preToolId of ['tool-denoise', 'tool-clean']) {
    const vals = toolMap.get(preToolId);
    const def = TOOLS.find((t) => t.id === preToolId);
    if (vals && def) {
      preRobotFilters.push(...def.toFfmpeg(vals, ffmpegCtx).filters);
    }
  }

  // 3. Active primary filter + optional secondary layered filter
  preRobotFilters.push(...effectRes.filters);
  if (secondaryRes && secondaryRes.filters.length > 0) {
    preRobotFilters.push(...secondaryRes.filters);
  }

  // 4. Post-effect tools (EQ -> Speed/Pitch -> Pan)
  for (const midToolId of ['tool-eq', 'tool-speed-pitch', 'tool-pan']) {
    const vals = toolMap.get(midToolId);
    const def = TOOLS.find((t) => t.id === midToolId);
    if (vals && def) {
      postRobotFilters.push(...def.toFfmpeg(vals, ffmpegCtx).filters);
    }
  }

  // 5. Fades
  if (payload.fadeIn > 0) {
    const d = Math.min(payload.fadeIn, expectedSpeedLen);
    postRobotFilters.push(`afade=t=in:st=0:d=${d.toFixed(3)}`);
  }

  if (payload.fadeOut > 0 && expectedSpeedLen > 0.1) {
    const d = Math.min(payload.fadeOut, expectedSpeedLen);
    const st = Math.max(0, expectedSpeedLen - d);
    postRobotFilters.push(`afade=t=out:st=${st.toFixed(3)}:d=${d.toFixed(3)}`);
  }

  // 6. Audio tail padding for reverb/echo presets
  if (hasAudioTail) {
    postRobotFilters.push(`apad=pad_dur=${tailSeconds}`);
  }

  // 7. Output volume & normalization tools
  for (const endToolId of ['tool-volume', 'tool-normalize']) {
    const vals = toolMap.get(endToolId);
    const def = TOOLS.find((t) => t.id === endToolId);
    if (vals && def) {
      postRobotFilters.push(...def.toFfmpeg(vals, ffmpegCtx).filters);
    }
  }

  const combined = [...preRobotFilters, ...postRobotFilters];
  const robotMod = effectRes.robot ?? secondaryRes?.robot;

  if (robotMod && robotMod.mix > 0.005) {
    const mix = Math.max(0, Math.min(1, robotMod.mix));
    const dryGain = Math.max(0.05, 1 - mix * 0.8).toFixed(3);
    const wetGain = mix.toFixed(3);
    const freq = Math.round(robotMod.freq);
    const evalDur = Math.ceil(expectedSpeedLen + tailSeconds + 2);

    const preChain = preRobotFilters.join(',');
    const postChain = postRobotFilters.length > 0 ? `,${postRobotFilters.join(',')}` : '';

    const filterComplex =
      `[0:a]${preChain},asplit=2[dry][torobot];` +
      `aevalsrc=sin(2*PI*${freq}*t)|sin(2*PI*${freq}*t):s=${sr}:c=stereo:d=${evalDur}[mod];` +
      `[torobot][mod]amultiply[wet];` +
      `[dry]volume=${dryGain}[dryg];` +
      `[wet]volume=${wetGain}[wetg];` +
      `[dryg][wetg]amix=inputs=2:duration=first:normalize=0${postChain}[aout]`;

    return {
      filters: [...preRobotFilters, `robot(mix=${mix},freq=${freq})`, ...postRobotFilters],
      filterComplex,
      simpleAf: null,
      trimStart,
      trimEnd,
      trimmedInputDuration,
      expectedOutputDuration,
      hasAudioTail,
    };
  }

  return {
    filters: combined,
    filterComplex: null,
    simpleAf: combined.join(','),
    trimStart,
    trimEnd,
    trimmedInputDuration,
    expectedOutputDuration,
    hasAudioTail,
  };
}
