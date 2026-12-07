import type { EffectSettings } from '../../shared/settings';

export interface FilterBuildInput {
  settings: EffectSettings;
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

export function buildFfmpegAudioGraph({
  settings,
  sampleRate = 44100,
  inputDuration,
  supportsRubberband,
  isVideoOutput,
}: FilterBuildInput): FilterBuildResult {
  const sr = Math.max(8000, Math.min(192000, Math.round(sampleRate || 44100)));
  const safeDuration = Math.max(0.1, Number.isFinite(inputDuration) ? inputDuration : 60);

  const trimStart = Math.max(0, Math.min(settings.trim.start, Math.max(0, safeDuration - 0.1)));
  const trimEnd = Math.max(trimStart + 0.05, Math.min(settings.trim.end, safeDuration));
  const trimmedInputDuration = Math.max(0.05, trimEnd - trimStart);
  const needsTrim = trimStart > 0.01 || trimEnd < safeDuration - 0.02;

  const expectedSpeedLen = trimmedInputDuration / settings.speed;
  const hasAudioTail = !isVideoOutput && (settings.echo.mix > 0 || settings.reverb > 0);
  const tailSeconds = hasAudioTail ? 2.5 : 0;
  const expectedOutputDuration = expectedSpeedLen + tailSeconds;

  const preRobotFilters: string[] = [];
  const postRobotFilters: string[] = [];

  // Normalize layout to stereo float for consistent downstream DSP
  preRobotFilters.push(`aformat=sample_fmts=fltp:sample_rates=${sr}:channel_layouts=stereo`);

  // 1. atrim + asetpts (for audio-only; video handles -ss/-t at demuxer level to keep A/V synced)
  if (needsTrim && !isVideoOutput) {
    preRobotFilters.push(`atrim=start=${trimStart.toFixed(3)}:end=${trimEnd.toFixed(3)}`);
    preRobotFilters.push('asetpts=PTS-STARTPTS');
  }

  // 2. afftdn noise reduction
  if (settings.denoise > 0) {
    const nr = (6 + settings.denoise * 39).toFixed(1);
    preRobotFilters.push(`afftdn=nr=${nr}:nf=-40`);
  }

  // 3. clean (highpass + compressor)
  if (settings.clean) {
    preRobotFilters.push('highpass=f=90');
    preRobotFilters.push('acompressor=threshold=-22dB:ratio=4:attack=10:release=120');
  }

  // 4. 5-band Equalizer (60, 230, 910, 3600, 14000 Hz)
  const [b0, b1, b2, b3, b4] = settings.eq;
  if (Math.abs(b0) > 0.01) {
    preRobotFilters.push(`bass=g=${b0.toFixed(2)}:f=60:width_type=q:w=1`);
  }
  if (Math.abs(b1) > 0.01) {
    preRobotFilters.push(`equalizer=f=230:width_type=q:w=1:g=${b1.toFixed(2)}`);
  }
  if (Math.abs(b2) > 0.01) {
    preRobotFilters.push(`equalizer=f=910:width_type=q:w=1:g=${b2.toFixed(2)}`);
  }
  if (Math.abs(b3) > 0.01) {
    preRobotFilters.push(`equalizer=f=3600:width_type=q:w=1:g=${b3.toFixed(2)}`);
  }
  if (Math.abs(b4) > 0.01) {
    preRobotFilters.push(`treble=g=${b4.toFixed(2)}:f=14000:width_type=q:w=1`);
  }

  // 5. Speed (with pitch) and independent Pitch Shift
  if (Math.abs(settings.speed - 1) > 0.005) {
    const targetRate = Math.round(sr * settings.speed);
    preRobotFilters.push(`asetrate=${targetRate}`);
    preRobotFilters.push(`aresample=${sr}`);
  }

  if (Math.abs(settings.pitchSemitones) > 0.01) {
    const pitchRatio = Math.pow(2, settings.pitchSemitones / 12);
    if (supportsRubberband) {
      preRobotFilters.push(`rubberband=pitch=${pitchRatio.toFixed(5)}`);
    } else {
      preRobotFilters.push(`asetrate=${Math.round(sr * pitchRatio)}`);
      preRobotFilters.push(`aresample=${sr}`);
      preRobotFilters.push(...buildAtempoChain(1 / pitchRatio));
    }
  }

  // 6. Distortion (asoftclip / acrusher) + lowpass
  if (settings.drive > 0) {
    const threshold = Math.max(0.08, 1 - settings.drive * 0.85);
    const outGain = 1 + settings.drive * 0.45;
    preRobotFilters.push(`asoftclip=type=tanh:threshold=${threshold.toFixed(3)}:output=${outGain.toFixed(2)}`);
    if (settings.drive > 0.65) {
      const bits = Math.max(5, Math.round(16 - settings.drive * 9));
      preRobotFilters.push(`acrusher=bits=${bits}:mix=${((settings.drive - 0.5) * 0.5).toFixed(2)}`);
    }
  }

  if (settings.lowpass < 19950) {
    preRobotFilters.push(`lowpass=f=${Math.round(settings.lowpass)}`);
  }

  // 7. Modulation: chorus, flanger, tremolo (and robot handled as split-mix below)
  if (settings.chorus > 0) {
    const outGain = (0.35 + settings.chorus * 0.55).toFixed(2);
    const spd1 = (0.8 + settings.chorus * 1.4).toFixed(2);
    const spd2 = (1.2 + settings.chorus * 1.6).toFixed(2);
    preRobotFilters.push(`chorus=0.55:${outGain}:35|52:0.42|0.32:0.25|0.35:${spd1}|${spd2}`);
  }

  if (settings.flanger > 0) {
    const depth = (1 + settings.flanger * 6).toFixed(2);
    const regen = Math.round(settings.flanger * 65);
    const width = Math.round(35 + settings.flanger * 60);
    const speed = (0.3 + settings.flanger * 1.2).toFixed(2);
    preRobotFilters.push(`flanger=delay=2:depth=${depth}:regen=${regen}:width=${width}:speed=${speed}`);
  }

  if (settings.tremolo.depth > 0) {
    preRobotFilters.push(
      `tremolo=f=${settings.tremolo.rate.toFixed(2)}:d=${settings.tremolo.depth.toFixed(2)}`
    );
  }

  // 8. Echo & Reverb (+ optional apad tail for echo/reverb)
  if (settings.echo.mix > 0) {
    const delayMs = Math.max(50, Math.round(settings.echo.delay * 1000));
    const decay = Math.min(0.85, Math.max(0.05, settings.echo.feedback)).toFixed(2);
    const outGain = Math.min(0.95, 0.4 + settings.echo.mix * 0.55).toFixed(2);
    postRobotFilters.push(`aecho=0.85:${outGain}:${delayMs}:${decay}`);
  }

  if (settings.reverb > 0) {
    const r = settings.reverb;
    const d1 = (0.18 + r * 0.52).toFixed(2);
    const d2 = (0.14 + r * 0.45).toFixed(2);
    const d3 = (0.1 + r * 0.38).toFixed(2);
    const d4 = (0.08 + r * 0.32).toFixed(2);
    const outG = (0.55 + r * 0.35).toFixed(2);
    postRobotFilters.push(`aecho=0.8:${outG}:53|89|137|211:${d1}|${d2}|${d3}|${d4}`);
  }

  if (hasAudioTail) {
    postRobotFilters.push(`apad=pad_dur=${tailSeconds}`);
  }

  // 9. Pan via stereotools
  if (Math.abs(settings.pan) > 0.01) {
    postRobotFilters.push(`stereotools=balance_out=${settings.pan.toFixed(3)}`);
  }

  // 10. Fades, volume, and loudnorm
  if (settings.fadeIn > 0) {
    const d = Math.min(settings.fadeIn, expectedSpeedLen);
    postRobotFilters.push(`afade=t=in:st=0:d=${d.toFixed(3)}`);
  }

  if (settings.fadeOut > 0 && expectedSpeedLen > 0.1) {
    const d = Math.min(settings.fadeOut, expectedSpeedLen);
    const st = Math.max(0, expectedSpeedLen - d);
    postRobotFilters.push(`afade=t=out:st=${st.toFixed(3)}:d=${d.toFixed(3)}`);
  }

  if (Math.abs(settings.volume - 1.0) > 0.005) {
    postRobotFilters.push(`volume=${settings.volume.toFixed(3)}`);
  }

  if (settings.normalize) {
    postRobotFilters.push('loudnorm=I=-16:TP=-1.5:LRA=11');
  }

  const combined = [...preRobotFilters, ...postRobotFilters];

  if (settings.robot.mix > 0) {
    const mix = settings.robot.mix;
    const dryGain = Math.max(0.05, 1 - mix * 0.8).toFixed(3);
    const wetGain = mix.toFixed(3);
    const freq = Math.round(settings.robot.freq);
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
