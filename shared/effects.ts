import { z } from 'zod';

export type EffectCategory =
  | 'ميكروفون'
  | 'زوامل وشيلات'
  | 'قاعات'
  | 'أصوات مميزة'
  | 'موسيقى'
  | 'تأثيرات';

export interface EffectParamDef {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  default: number;
  unit?: string;
}

export interface WebAudioChainHandle {
  input: AudioNode;
  output: AudioNode;
  update: (values: Record<string, number>, ctx: BaseAudioContext) => void;
  dispose: () => void;
  getPlaybackFactor?: (values: Record<string, number>) => {
    speed: number;
    pitchSemitones: number;
  };
}

export interface FfmpegBuildCtx {
  sampleRate: number;
  expectedDuration: number;
  supportsRubberband: boolean;
}

export interface FfmpegEffectResult {
  filters: string[];
  robot?: { mix: number; freq: number };
  hasTail?: boolean;
}

export interface EffectDefinition {
  id: string;
  name: string;
  category: EffectCategory;
  description: string;
  badge?: 'diamond' | 'جديد';
  kind: 'filter' | 'tool';
  params: EffectParamDef[];
  toWebAudio: (
    values: Record<string, number>,
    ctx: BaseAudioContext
  ) => WebAudioChainHandle;
  toFfmpeg: (
    values: Record<string, number>,
    ctx: FfmpegBuildCtx
  ) => FfmpegEffectResult;
}

// ---------- Shared DSP utilities ----------

function smoothSet(param: AudioParam, value: number, ctx: BaseAudioContext): void {
  const now = ctx.currentTime;
  if (typeof param.setTargetAtTime === 'function') {
    param.setTargetAtTime(value, now, 0.02);
  } else {
    param.value = value;
  }
}

function makeCurve(amount: number, samples = 1024): Float32Array<ArrayBuffer> {
  const k = Math.max(0, amount) * 120;
  const buf = new ArrayBuffer(samples * Float32Array.BYTES_PER_ELEMENT);
  const curve = new Float32Array(buf);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = ((1 + k) * x) / (1 + k * Math.abs(x));
  }
  return curve;
}

const impulseCache = new WeakMap<BaseAudioContext, AudioBuffer>();

function getWarmImpulse(ctx: BaseAudioContext): AudioBuffer {
  const cached = impulseCache.get(ctx);
  if (cached) return cached;
  const length = Math.floor(ctx.sampleRate * 2.6);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      const white = Math.random() * 2 - 1;
      const damp = 0.25 + 0.45 * (1 - t);
      lp = lp + damp * (white - lp);
      const predelay = i < ctx.sampleRate * 0.018 ? i / (ctx.sampleRate * 0.018) : 1;
      data[i] = lp * predelay * Math.pow(1 - t, 2.45);
    }
  }
  impulseCache.set(ctx, buffer);
  return buffer;
}

function makeBiquad(
  ctx: BaseAudioContext,
  type: BiquadFilterType,
  freq: number,
  gain = 0,
  q = 1
): BiquadFilterNode {
  const node = ctx.createBiquadFilter();
  node.type = type;
  node.frequency.value = freq;
  node.gain.value = gain;
  node.Q.value = q;
  return node;
}

function createPassthrough(ctx: BaseAudioContext): WebAudioChainHandle {
  const g = ctx.createGain();
  return {
    input: g,
    output: g,
    update: () => undefined,
    dispose: () => g.disconnect(),
  };
}

function buildAtempoList(factor: number): string[] {
  const out: string[] = [];
  let rem = factor;
  while (rem > 2.0 + 1e-6) {
    out.push('atempo=2.0');
    rem /= 2.0;
  }
  while (rem < 0.5 - 1e-6) {
    out.push('atempo=0.5');
    rem /= 0.5;
  }
  if (Math.abs(rem - 1.0) > 1e-4) {
    out.push(`atempo=${rem.toFixed(5)}`);
  }
  return out;
}

function buildPitchFilters(
  semitones: number,
  ctx: FfmpegBuildCtx
): string[] {
  if (Math.abs(semitones) < 0.05) return [];
  const ratio = Math.pow(2, semitones / 12);
  if (ctx.supportsRubberband) {
    return [`rubberband=pitch=${ratio.toFixed(5)}`];
  }
  return [
    `asetrate=${Math.round(ctx.sampleRate * ratio)}`,
    `aresample=${ctx.sampleRate}`,
    ...buildAtempoList(1 / ratio),
  ];
}

// Reusable parametric WebAudio chain builder for rich multi-effect filters
interface RichConfig {
  hp?: (v: Record<string, number>) => number;
  lp?: (v: Record<string, number>) => number;
  bass?: (v: Record<string, number>) => number;
  mid?: (v: Record<string, number>) => number;
  presence?: (v: Record<string, number>) => number;
  air?: (v: Record<string, number>) => number;
  comp?: (v: Record<string, number>) => number;
  drive?: (v: Record<string, number>) => number;
  chorus?: (v: Record<string, number>) => { mix: number; rate: number };
  flange?: (v: Record<string, number>) => { mix: number; rate: number; depthMs: number };
  trem?: (v: Record<string, number>) => { depth: number; rate: number };
  robot?: (v: Record<string, number>) => { mix: number; freq: number };
  echo?: (v: Record<string, number>) => { mix: number; delay: number; fb: number };
  pingPong?: (v: Record<string, number>) => { mix: number; delay: number; fb: number };
  reverb?: (v: Record<string, number>) => number;
  reverbTone?: (v: Record<string, number>) => number;
  stereoWidth?: (v: Record<string, number>) => number;
  vocalCut?: (v: Record<string, number>) => number;
  dryMix?: (v: Record<string, number>) => number;
  gain?: (v: Record<string, number>) => number;
  playback?: (v: Record<string, number>) => { speed: number; pitchSemitones: number };
}

function createRichWebAudio(
  cfg: RichConfig
): (values: Record<string, number>, ctx: BaseAudioContext) => WebAudioChainHandle {
  return (initialValues, ctx) => {
    const input = ctx.createGain();
    const hp = makeBiquad(ctx, 'highpass', 10);
    const bass = makeBiquad(ctx, 'lowshelf', 110, 0);
    const mid = makeBiquad(ctx, 'peaking', 900, 0, 1);
    const pres = makeBiquad(ctx, 'peaking', 3600, 0, 1);
    const air = makeBiquad(ctx, 'highshelf', 11000, 0);
    const comp = ctx.createDynamicsCompressor();
    const ws = ctx.createWaveShaper();
    ws.oversample = '4x';
    const lp = makeBiquad(ctx, 'lowpass', 20000);

    // Optional Center Vocal Separation (Mid-Side phase subtraction + low-end mono keep)
    const vcDry = ctx.createGain();
    const vcWet = ctx.createGain();
    const vcSplitter = ctx.createChannelSplitter(2);
    const vcMerger = ctx.createChannelMerger(2);
    const vcInvR = ctx.createGain();
    vcInvR.gain.value = -0.95;
    const vcInvL = ctx.createGain();
    vcInvL.gain.value = -0.95;
    const vcLowKeep = makeBiquad(ctx, 'lowpass', 145);
    const vcLowGain = ctx.createGain();
    vcLowGain.gain.value = 0.55;
    const vcStageOut = ctx.createGain();

    // Tremolo
    const tremGain = ctx.createGain();
    const tremOsc = ctx.createOscillator();
    const tremDepth = ctx.createGain();
    tremOsc.frequency.value = 5;
    tremDepth.gain.value = 0;
    tremOsc.connect(tremDepth);
    tremDepth.connect(tremGain.gain);
    tremOsc.start();

    // Robot
    const ringDry = ctx.createGain();
    const ringWet = ctx.createGain();
    const ringScale = ctx.createGain();
    const ringOsc = ctx.createOscillator();
    ringWet.gain.value = 0;
    ringOsc.frequency.value = 60;
    ringOsc.connect(ringScale);
    ringScale.connect(ringWet.gain);
    ringOsc.start();
    const modSum = ctx.createGain();

    // Chorus
    const chorusDelay = ctx.createDelay(0.1);
    const chorusMix = ctx.createGain();
    const chorusOsc = ctx.createOscillator();
    const chorusDepth = ctx.createGain();
    chorusDelay.delayTime.value = 0.024;
    chorusOsc.frequency.value = 0.9;
    chorusDepth.gain.value = 0.004;
    chorusOsc.connect(chorusDepth);
    chorusDepth.connect(chorusDelay.delayTime);
    chorusOsc.start();

    // Flanger
    const flangeDelay = ctx.createDelay(0.1);
    const flangeMix = ctx.createGain();
    const flangeFb = ctx.createGain();
    const flangeOsc = ctx.createOscillator();
    const flangeDepth = ctx.createGain();
    flangeDelay.delayTime.value = 0.004;
    flangeOsc.frequency.value = 0.35;
    flangeDepth.gain.value = 0.002;
    flangeOsc.connect(flangeDepth);
    flangeDepth.connect(flangeDelay.delayTime);
    flangeOsc.start();

    const postMod = ctx.createGain();

    // Stereo Width Matrix (L/R Mid-Side enhancer)
    const widthSplit = ctx.createChannelSplitter(2);
    const widthMerge = ctx.createChannelMerger(2);
    const wLL = ctx.createGain();
    const wLR = ctx.createGain();
    const wRL = ctx.createGain();
    const wRR = ctx.createGain();

    // Standard Mono/Stereo Echo
    const delayNode = ctx.createDelay(2.0);
    const echoLp = makeBiquad(ctx, 'lowpass', 5200);
    const fbGain = ctx.createGain();
    const echoGain = ctx.createGain();

    // True L <-> R Stereo Ping-Pong Delay
    const ppSplit = ctx.createChannelSplitter(2);
    const ppDelayL = ctx.createDelay(2.0);
    const ppDelayR = ctx.createDelay(2.0);
    const ppFbL = ctx.createGain();
    const ppFbR = ctx.createGain();
    const ppMerge = ctx.createChannelMerger(2);
    const ppMix = ctx.createGain();

    // Reverb with adjustable tone damping
    const convolver = ctx.createConvolver();
    convolver.buffer = getWarmImpulse(ctx);
    const reverbLp = makeBiquad(ctx, 'lowpass', 14000);
    const reverbGain = ctx.createGain();
    const dryMaster = ctx.createGain();
    const output = ctx.createGain();

    // Connect chain once — never rebuilt during slider dragging!
    input.connect(hp);
    hp.connect(bass);
    bass.connect(mid);
    mid.connect(pres);
    pres.connect(air);
    air.connect(comp);
    comp.connect(ws);
    ws.connect(lp);

    // Vocal Cut parallel cross-path
    lp.connect(vcDry);
    vcDry.connect(vcStageOut);

    lp.connect(vcSplitter);
    lp.connect(vcLowKeep);
    vcLowKeep.connect(vcLowGain);
    vcLowGain.connect(vcStageOut);

    vcSplitter.connect(vcMerger, 0, 0);
    vcSplitter.connect(vcInvR, 1);
    vcInvR.connect(vcMerger, 0, 0);
    vcSplitter.connect(vcMerger, 1, 1);
    vcSplitter.connect(vcInvL, 0);
    vcInvL.connect(vcMerger, 0, 1);
    vcMerger.connect(vcWet);
    vcWet.connect(vcStageOut);

    vcStageOut.connect(tremGain);

    tremGain.connect(ringDry);
    tremGain.connect(ringWet);
    ringDry.connect(modSum);
    ringWet.connect(modSum);

    modSum.connect(postMod);
    modSum.connect(chorusDelay);
    chorusDelay.connect(chorusMix);
    chorusMix.connect(postMod);

    modSum.connect(flangeDelay);
    flangeDelay.connect(flangeMix);
    flangeMix.connect(postMod);
    flangeDelay.connect(flangeFb);
    flangeFb.connect(flangeDelay);

    // Stereo matrix output
    postMod.connect(widthSplit);
    widthSplit.connect(wLL, 0);
    widthSplit.connect(wLR, 1);
    widthSplit.connect(wRL, 0);
    widthSplit.connect(wRR, 1);
    wLL.connect(widthMerge, 0, 0);
    wLR.connect(widthMerge, 0, 0);
    wRL.connect(widthMerge, 0, 1);
    wRR.connect(widthMerge, 0, 1);

    widthMerge.connect(dryMaster);
    dryMaster.connect(output);

    // Standard echo
    widthMerge.connect(delayNode);
    delayNode.connect(echoLp);
    echoLp.connect(echoGain);
    echoGain.connect(output);
    echoLp.connect(fbGain);
    fbGain.connect(delayNode);

    // Ping-Pong echo
    widthMerge.connect(ppSplit);
    ppSplit.connect(ppDelayL, 0);
    ppDelayL.connect(ppFbL);
    ppFbL.connect(ppDelayR);
    ppDelayR.connect(ppFbR);
    ppFbR.connect(ppDelayL);
    ppDelayL.connect(ppMerge, 0, 0);
    ppDelayR.connect(ppMerge, 0, 1);
    ppMerge.connect(ppMix);
    ppMix.connect(output);

    // Reverb
    widthMerge.connect(convolver);
    convolver.connect(reverbLp);
    reverbLp.connect(reverbGain);
    reverbGain.connect(output);

    let lastDrive = -1;

    const update = (v: Record<string, number>, c: BaseAudioContext) => {
      smoothSet(hp.frequency, cfg.hp ? cfg.hp(v) : 10, c);
      smoothSet(lp.frequency, cfg.lp ? cfg.lp(v) : 20000, c);
      smoothSet(bass.gain, cfg.bass ? cfg.bass(v) : 0, c);
      smoothSet(mid.gain, cfg.mid ? cfg.mid(v) : 0, c);
      smoothSet(pres.gain, cfg.presence ? cfg.presence(v) : 0, c);
      smoothSet(air.gain, cfg.air ? cfg.air(v) : 0, c);

      const vc = cfg.vocalCut ? Math.max(0, Math.min(1, cfg.vocalCut(v))) : 0;
      smoothSet(vcDry.gain, 1 - vc, c);
      smoothSet(vcWet.gain, vc * 1.15, c);
      smoothSet(vcLowGain.gain, vc * 0.55, c);

      const compAmt = cfg.comp ? cfg.comp(v) : 0;
      smoothSet(comp.threshold, compAmt > 0 ? -10 - compAmt * 22 : 0, c);
      smoothSet(comp.ratio, compAmt > 0 ? 1 + compAmt * 4 : 1, c);

      const drv = cfg.drive ? cfg.drive(v) : 0;
      if (Math.abs(drv - lastDrive) > 0.005) {
        ws.curve = drv > 0.005 ? makeCurve(drv) : null;
        lastDrive = drv;
      }

      if (cfg.trem) {
        const t = cfg.trem(v);
        smoothSet(tremGain.gain, 1 - t.depth / 2, c);
        smoothSet(tremDepth.gain, t.depth / 2, c);
        smoothSet(tremOsc.frequency, t.rate, c);
      } else {
        smoothSet(tremGain.gain, 1, c);
        smoothSet(tremDepth.gain, 0, c);
      }

      if (cfg.robot) {
        const r = cfg.robot(v);
        smoothSet(ringScale.gain, r.mix, c);
        smoothSet(ringDry.gain, 1 - r.mix * 0.72, c);
        smoothSet(ringOsc.frequency, r.freq, c);
      } else {
        smoothSet(ringScale.gain, 0, c);
        smoothSet(ringDry.gain, 1, c);
      }

      if (cfg.chorus) {
        const ch = cfg.chorus(v);
        smoothSet(chorusMix.gain, ch.mix * 0.72, c);
        smoothSet(chorusOsc.frequency, ch.rate, c);
      } else {
        smoothSet(chorusMix.gain, 0, c);
      }

      if (cfg.flange) {
        const fl = cfg.flange(v);
        smoothSet(flangeMix.gain, fl.mix * 0.72, c);
        smoothSet(flangeFb.gain, fl.mix * 0.58, c);
        smoothSet(flangeOsc.frequency, fl.rate, c);
        smoothSet(flangeDepth.gain, fl.depthMs / 1000, c);
      } else {
        smoothSet(flangeMix.gain, 0, c);
        smoothSet(flangeFb.gain, 0, c);
      }

      // Stereo Width matrix: w = 1 -> identity (1,0,0,1); w = 2 -> wide M/S
      const sw = cfg.stereoWidth ? Math.max(0, Math.min(2.2, cfg.stereoWidth(v))) : 1;
      const sameG = 0.5 + 0.5 * sw;
      const crossG = 0.5 - 0.5 * sw;
      smoothSet(wLL.gain, sameG, c);
      smoothSet(wLR.gain, crossG, c);
      smoothSet(wRL.gain, crossG, c);
      smoothSet(wRR.gain, sameG, c);

      if (cfg.echo) {
        const e = cfg.echo(v);
        smoothSet(delayNode.delayTime, Math.max(0.02, Math.min(1.85, e.delay)), c);
        smoothSet(fbGain.gain, Math.min(0.86, Math.max(0, e.fb)), c);
        smoothSet(echoGain.gain, e.mix * 0.78, c);
      } else {
        smoothSet(echoGain.gain, 0, c);
        smoothSet(fbGain.gain, 0, c);
      }

      if (cfg.pingPong) {
        const pp = cfg.pingPong(v);
        smoothSet(ppDelayL.delayTime, Math.max(0.03, Math.min(1.6, pp.delay)), c);
        smoothSet(ppDelayR.delayTime, Math.max(0.03, Math.min(1.6, pp.delay * 1.15)), c);
        smoothSet(ppFbL.gain, Math.min(0.84, Math.max(0, pp.fb)), c);
        smoothSet(ppFbR.gain, Math.min(0.84, Math.max(0, pp.fb)), c);
        smoothSet(ppMix.gain, pp.mix * 0.88, c);
      } else {
        smoothSet(ppMix.gain, 0, c);
        smoothSet(ppFbL.gain, 0, c);
        smoothSet(ppFbR.gain, 0, c);
      }

      const rev = cfg.reverb ? cfg.reverb(v) : 0;
      smoothSet(reverbGain.gain, rev * 1.18, c);
      smoothSet(reverbLp.frequency, cfg.reverbTone ? cfg.reverbTone(v) : 14000, c);
      smoothSet(dryMaster.gain, cfg.dryMix ? cfg.dryMix(v) : 1, c);
      smoothSet(output.gain, cfg.gain ? cfg.gain(v) : 1, c);
    };

    update(initialValues, ctx);

    return {
      input,
      output,
      update,
      getPlaybackFactor: cfg.playback,
      dispose: () => {
        try {
          tremOsc.stop();
          ringOsc.stop();
          chorusOsc.stop();
          flangeOsc.stop();
        } catch {
          // ignore
        }
        input.disconnect();
        output.disconnect();
      },
    };
  };
}

function reverbFilterStr(amount: number, sizeScale = 1): string {
  const r = Math.max(0, Math.min(1, amount));
  if (r < 0.01) return '';
  const t1 = Math.round(38 * sizeScale);
  const t2 = Math.round(67 * sizeScale);
  const t3 = Math.round(109 * sizeScale);
  const t4 = Math.round(169 * sizeScale);
  const d1 = (0.14 + r * 0.48).toFixed(2);
  const d2 = (0.11 + r * 0.42).toFixed(2);
  const d3 = (0.08 + r * 0.34).toFixed(2);
  const d4 = (0.06 + r * 0.28).toFixed(2);
  const outG = (0.5 + r * 0.36).toFixed(2);
  return `aecho=0.82:${outG}:${t1}|${t2}|${t3}|${t4}:${d1}|${d2}|${d3}|${d4}`;
}

function echoFilterStr(mix: number, delaySec: number, fb: number): string {
  if (mix < 0.01) return '';
  const ms = Math.max(40, Math.round(delaySec * 1000));
  const decay = Math.min(0.85, Math.max(0.05, fb)).toFixed(2);
  const outG = Math.min(0.95, 0.4 + mix * 0.52).toFixed(2);
  return `aecho=0.85:${outG}:${ms}:${decay}`;
}

interface EchoReverbPresetOpts {
  id: string;
  name: string;
  description: string;
  badge?: 'diamond' | 'جديد';
  echoPower: number;
  echoDelay: number;
  reverbTime: number;
  roomSize: number;
  repeatLevel: number;
  mix: number;
  reverbTone?: number;
  bass?: number;
  presence?: number;
  pingPongMode?: boolean;
}

function makeEchoReverbEffect(opts: EchoReverbPresetOpts): EffectDefinition {
  const params: EffectParamDef[] = [
    { key: 'echoPower', label: 'قوة الصدى', min: 0, max: 1, step: 0.01, default: opts.echoPower, unit: '%' },
    { key: 'echoDelay', label: 'مدة الصدى', min: 0.04, max: 1.4, step: 0.01, default: opts.echoDelay, unit: 'ث' },
    { key: 'reverbTime', label: 'زمن الارتداد', min: 0, max: 1, step: 0.01, default: opts.reverbTime, unit: '%' },
    { key: 'roomSize', label: 'حجم المكان الصوتي', min: 0.3, max: 1.8, step: 0.05, default: opts.roomSize, unit: 'x' },
    { key: 'repeatLevel', label: 'تكرار الصوت', min: 0, max: 0.85, step: 0.01, default: opts.repeatLevel, unit: '%' },
    { key: 'mix', label: 'درجة المزج', min: 0, max: 1, step: 0.01, default: opts.mix, unit: '%' },
  ];

  const getEcho = (v: Record<string, number>) => {
    const mx = v.mix ?? opts.mix;
    const ep = v.echoPower ?? opts.echoPower;
    const dl = (v.echoDelay ?? opts.echoDelay) * Math.max(0.6, Math.min(1.4, (v.roomSize ?? opts.roomSize) * 0.78));
    const rp = v.repeatLevel ?? opts.repeatLevel;
    return { mix: ep * mx, delay: dl, fb: rp };
  };

  return {
    id: opts.id,
    name: opts.name,
    category: 'قاعات',
    description: opts.description,
    badge: opts.badge,
    kind: 'filter',
    params,
    toWebAudio: createRichWebAudio({
      bass: () => opts.bass ?? 0,
      presence: () => opts.presence ?? 1.5,
      reverbTone: () => opts.reverbTone ?? 11500,
      echo: opts.pingPongMode ? undefined : getEcho,
      pingPong: opts.pingPongMode ? getEcho : undefined,
      reverb: (v) => (v.reverbTime ?? opts.reverbTime) * (v.mix ?? opts.mix),
    }),
    toFfmpeg: (v) => {
      const mx = v.mix ?? opts.mix;
      const ep = v.echoPower ?? opts.echoPower;
      const dl = (v.echoDelay ?? opts.echoDelay) * Math.max(0.6, Math.min(1.4, (v.roomSize ?? opts.roomSize) * 0.78));
      const rp = v.repeatLevel ?? opts.repeatLevel;
      const rt = (v.reverbTime ?? opts.reverbTime) * mx;
      const sz = v.roomSize ?? opts.roomSize;
      const filters: string[] = [];
      if (opts.bass && Math.abs(opts.bass) > 0.1) filters.push(`bass=g=${opts.bass.toFixed(1)}:f=100`);
      if (opts.presence && Math.abs(opts.presence) > 0.1) {
        filters.push(`equalizer=f=3500:width_type=q:w=1:g=${opts.presence.toFixed(1)}`);
      }
      if (opts.pingPongMode && ep * mx > 0.01) {
        const msL = Math.max(40, Math.round(dl * 1000));
        const msR = Math.max(55, Math.round(dl * 1180));
        const dL = Math.min(0.84, Math.max(0.08, rp)).toFixed(2);
        const dR = Math.min(0.84, Math.max(0.08, rp * 0.9)).toFixed(2);
        const outG = Math.min(0.95, 0.42 + ep * mx * 0.5).toFixed(2);
        filters.push(`aecho=0.84:${outG}:${msL}|${msR}:${dL}|${dR}`);
      } else {
        const ec = echoFilterStr(ep * mx, dl, rp);
        if (ec) filters.push(ec);
      }
      const rv = reverbFilterStr(rt, sz);
      if (rv) filters.push(rv);
      return { filters, hasTail: ep * mx > 0.01 || rt > 0.01 };
    },
  };
}

// ---------- Filter Presets (CapCut Tile Grid) ----------

export const EFFECTS: EffectDefinition[] = [
  {
    id: 'original',
    name: 'أصلي',
    category: 'ميكروفون',
    description: 'الصوت الخام بدون تعديل',
    kind: 'filter',
    params: [],
    toWebAudio: (_v, ctx) => createPassthrough(ctx),
    toFfmpeg: () => ({ filters: [] }),
  },
  {
    id: 'mic-echo',
    name: 'صدى الميكروفون',
    category: 'ميكروفون',
    description: 'صدى واضح وموزون للغناء والكلام',
    badge: 'diamond',
    kind: 'filter',
    params: [
      { key: 'mix', label: 'قوة الصدى', min: 0, max: 1, step: 0.01, default: 0.48, unit: '%' },
      { key: 'delay', label: 'مدة الصدى', min: 0.05, max: 1, step: 0.01, default: 0.32, unit: 'ث' },
      { key: 'repeat', label: 'تكرار الصدى', min: 0, max: 0.85, step: 0.01, default: 0.42, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      echo: (v) => ({ mix: v.mix ?? 0.48, delay: v.delay ?? 0.32, fb: v.repeat ?? 0.42 }),
    }),
    toFfmpeg: (v) => {
      const f = echoFilterStr(v.mix ?? 0.48, v.delay ?? 0.32, v.repeat ?? 0.42);
      return { filters: f ? [f] : [], hasTail: (v.mix ?? 0) > 0 };
    },
  },
  {
    id: 'music-hall',
    name: 'قاعة الموسيقى',
    category: 'قاعات',
    description: 'رحابة موسيقية فاخرة مع ثقل متوازن',
    badge: 'diamond',
    kind: 'filter',
    params: [
      { key: 'size', label: 'حجم القاعة', min: 0.2, max: 1.6, step: 0.05, default: 1.0, unit: 'x' },
      { key: 'wet', label: 'جفاف / رطوبة', min: 0, max: 1, step: 0.01, default: 0.62, unit: '%' },
      { key: 'bass', label: 'ثقل الجهير', min: -6, max: 10, step: 0.5, default: 3, unit: 'dB' },
    ],
    toWebAudio: createRichWebAudio({
      reverb: (v) => v.wet ?? 0.62,
      bass: (v) => v.bass ?? 3,
    }),
    toFfmpeg: (v) => {
      const filters: string[] = [];
      if (Math.abs(v.bass ?? 3) > 0.1) filters.push(`bass=g=${(v.bass ?? 3).toFixed(1)}:f=100`);
      const rv = reverbFilterStr(v.wet ?? 0.62, v.size ?? 1.0);
      if (rv) filters.push(rv);
      return { filters, hasTail: (v.wet ?? 0) > 0 };
    },
  },
  {
    id: 'chatterbox',
    name: 'ثرثار',
    category: 'قاعات',
    description: 'تجاوب مكاني حيوي وسريع',
    kind: 'filter',
    params: [
      { key: 'size', label: 'حجم المكان', min: 0.3, max: 1.4, step: 0.05, default: 0.75, unit: 'x' },
      { key: 'clarity', label: 'الوضوح', min: -6, max: 8, step: 0.5, default: 3, unit: 'dB' },
      { key: 'echo', label: 'قوة الصدى', min: 0, max: 1, step: 0.01, default: 0.45, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      presence: (v) => v.clarity ?? 3,
      echo: (v) => ({ mix: v.echo ?? 0.45, delay: 0.16 * (v.size ?? 0.75), fb: 0.35 }),
      reverb: (v) => (v.echo ?? 0.45) * 0.45,
    }),
    toFfmpeg: (v) => {
      const filters: string[] = [];
      if (Math.abs(v.clarity ?? 3) > 0.1) filters.push(`equalizer=f=3200:width_type=q:w=1:g=${(v.clarity ?? 3).toFixed(1)}`);
      const ec = echoFilterStr(v.echo ?? 0.45, 0.16 * (v.size ?? 0.75), 0.35);
      if (ec) filters.push(ec);
      return { filters, hasTail: (v.echo ?? 0) > 0 };
    },
  },
  {
    id: 'church-hall',
    name: 'كنيسة',
    category: 'قاعات',
    description: 'قبة حجرية عالية وصدى مهيب ممتد',
    kind: 'filter',
    params: [
      { key: 'size', label: 'حجم المكان', min: 0.6, max: 1.8, step: 0.05, default: 1.35, unit: 'x' },
      { key: 'clarity', label: 'الوضوح', min: -6, max: 8, step: 0.5, default: 2, unit: 'dB' },
      { key: 'echo', label: 'قوة الصدى', min: 0, max: 1, step: 0.01, default: 0.76, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      presence: (v) => v.clarity ?? 2,
      reverb: (v) => v.echo ?? 0.76,
      echo: (v) => ({ mix: (v.echo ?? 0.76) * 0.35, delay: 0.36 * (v.size ?? 1.35) * 0.7, fb: 0.4 }),
    }),
    toFfmpeg: (v) => {
      const filters: string[] = [];
      if (Math.abs(v.clarity ?? 2) > 0.1) filters.push(`equalizer=f=3400:width_type=q:w=1:g=${(v.clarity ?? 2).toFixed(1)}`);
      const rv = reverbFilterStr(v.echo ?? 0.76, v.size ?? 1.35);
      if (rv) filters.push(rv);
      return { filters, hasTail: (v.echo ?? 0) > 0 };
    },
  },
  {
    id: 'big-house',
    name: 'المنزل الكبير',
    category: 'قاعات',
    description: 'صدى غرفة واسعة دافئة',
    kind: 'filter',
    params: [
      { key: 'size', label: 'حجم المكان', min: 0.4, max: 1.5, step: 0.05, default: 0.95, unit: 'x' },
      { key: 'clarity', label: 'الوضوح', min: -6, max: 8, step: 0.5, default: 1.5, unit: 'dB' },
      { key: 'echo', label: 'قوة الصدى', min: 0, max: 1, step: 0.01, default: 0.42, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      presence: (v) => v.clarity ?? 1.5,
      reverb: (v) => v.echo ?? 0.42,
      echo: (v) => ({ mix: (v.echo ?? 0.42) * 0.25, delay: 0.22 * (v.size ?? 0.95), fb: 0.25 }),
    }),
    toFfmpeg: (v) => {
      const filters: string[] = [];
      if (Math.abs(v.clarity ?? 1.5) > 0.1) filters.push(`equalizer=f=3000:width_type=q:w=1:g=${(v.clarity ?? 1.5).toFixed(1)}`);
      const rv = reverbFilterStr(v.echo ?? 0.42, v.size ?? 0.95);
      if (rv) filters.push(rv);
      return { filters, hasTail: (v.echo ?? 0) > 0 };
    },
  },
  {
    id: 'deep-clear-female',
    name: 'صوت أنثوي عميق وواضح',
    category: 'أصوات مميزة',
    description: 'نعومة عميقة مع إشراق واضح بدون تغيّر السرعة',
    badge: 'جديد',
    kind: 'filter',
    params: [
      { key: 'pitch', label: 'حدة النغمة', min: -8, max: 8, step: 0.5, default: -2, unit: 'نغمة' },
      { key: 'timbre', label: 'جرس الصوت', min: -8, max: 8, step: 0.5, default: 3, unit: 'dB' },
      { key: 'clarity', label: 'الوضوح', min: 0, max: 1, step: 0.01, default: 0.5, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      playback: (v) => ({ speed: 1, pitchSemitones: v.pitch ?? -2 }),
      bass: (v) => ((v.timbre ?? 3) < 0 ? Math.abs(v.timbre ?? 3) : 2),
      presence: (v) => (v.timbre ?? 3) * 0.7 + (v.clarity ?? 0.5) * 4,
      air: (v) => Math.max(0, v.timbre ?? 3),
      comp: (v) => v.clarity ?? 0.5,
      hp: () => 80,
    }),
    toFfmpeg: (v, ctx) => {
      const filters: string[] = ['highpass=f=80'];
      const compAmt = v.clarity ?? 0.5;
      if (compAmt > 0.05) filters.push(`acompressor=threshold=-22dB:ratio=${(1 + compAmt * 3).toFixed(1)}`);
      const timbre = v.timbre ?? 3;
      if (Math.abs(timbre) > 0.1) {
        filters.push(`equalizer=f=3600:width_type=q:w=1:g=${(timbre * 0.7 + compAmt * 3).toFixed(1)}`);
        filters.push(`treble=g=${timbre.toFixed(1)}:f=11000`);
      }
      filters.push(...buildPitchFilters(v.pitch ?? -2, ctx));
      return { filters };
    },
  },
  {
    id: 'underwater',
    name: 'تحت الماء',
    category: 'تأثيرات',
    description: 'مكتوم ومتموّج كالأعماق',
    kind: 'filter',
    params: [
      { key: 'depth', label: 'عمق', min: 0, max: 1, step: 0.01, default: 0.55, unit: '%' },
      { key: 'wave', label: 'تموّج', min: 0, max: 1, step: 0.01, default: 0.7, unit: '%' },
      { key: 'muffle', label: 'كتامة', min: 300, max: 3000, step: 50, default: 850, unit: 'Hz' },
    ],
    toWebAudio: createRichWebAudio({
      lp: (v) => v.muffle ?? 850,
      chorus: (v) => ({ mix: v.wave ?? 0.7, rate: 0.8 + (v.wave ?? 0.7) * 1.2 }),
      reverb: (v) => (v.depth ?? 0.55) * 0.65,
      bass: (v) => (v.depth ?? 0.55) * 6,
    }),
    toFfmpeg: (v) => {
      const depth = v.depth ?? 0.55;
      const wave = v.wave ?? 0.7;
      const filters: string[] = [
        `bass=g=${(depth * 5).toFixed(1)}:f=110`,
        `lowpass=f=${Math.round(v.muffle ?? 850)}`,
        `chorus=0.55:${(0.4 + wave * 0.5).toFixed(2)}:35|52:0.4|0.3:0.25|0.35:1.5|2.0`,
      ];
      const rv = reverbFilterStr(depth * 0.65, 0.9);
      if (rv) filters.push(rv);
      return { filters, hasTail: depth > 0.05 };
    },
  },
  {
    id: 'robot',
    name: 'روبوت',
    category: 'أصوات مميزة',
    description: 'صوت آلي معدني مستقبلي',
    kind: 'filter',
    params: [
      { key: 'freq', label: 'نغمة الروبوت', min: 25, max: 300, step: 1, default: 70, unit: 'Hz' },
      { key: 'edge', label: 'حدّة', min: 0, max: 1, step: 0.01, default: 0.35, unit: '%' },
      { key: 'mix', label: 'قوة التأثير', min: 0, max: 1, step: 0.01, default: 0.75, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 110,
      comp: () => 0.6,
      drive: (v) => (v.edge ?? 0.35) * 0.55,
      robot: (v) => ({ mix: v.mix ?? 0.75, freq: v.freq ?? 70 }),
    }),
    toFfmpeg: (v) => {
      const filters: string[] = ['highpass=f=110', 'acompressor=threshold=-22dB:ratio=4'];
      const edge = v.edge ?? 0.35;
      if (edge > 0.05) filters.push(`asoftclip=type=tanh:threshold=${Math.max(0.2, 1 - edge * 0.7).toFixed(2)}`);
      return {
        filters,
        robot: { mix: v.mix ?? 0.75, freq: v.freq ?? 70 },
      };
    },
  },
  {
    id: 'studio-mic',
    name: 'ميكروفون استوديو',
    category: 'ميكروفون',
    description: 'جودة تسجيل احترافية صافية ودافئة',
    badge: 'diamond',
    kind: 'filter',
    params: [
      { key: 'denoise', label: 'إزالة الضوضاء', min: 0, max: 1, step: 0.01, default: 0.35, unit: '%' },
      { key: 'clarity', label: 'وضوح الكلام', min: 0, max: 8, step: 0.5, default: 3.5, unit: 'dB' },
      { key: 'comp', label: 'ضغط المستوى', min: 0, max: 1, step: 0.01, default: 0.6, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 85,
      lp: (v) => 19500 - (v.denoise ?? 0.35) * 3500,
      bass: () => 2.5,
      presence: (v) => v.clarity ?? 3.5,
      air: () => 2,
      comp: (v) => v.comp ?? 0.6,
      reverb: () => 0.14,
    }),
    toFfmpeg: (v) => {
      const dn = v.denoise ?? 0.35;
      const cmp = v.comp ?? 0.6;
      const filters: string[] = ['highpass=f=85', 'bass=g=2.5:f=100'];
      if (dn > 0.02) filters.push(`afftdn=nr=${(6 + dn * 28).toFixed(1)}:nf=-40`);
      if (cmp > 0.02) filters.push(`acompressor=threshold=-22dB:ratio=${(1 + cmp * 4).toFixed(1)}`);
      filters.push(`equalizer=f=3600:width_type=q:w=1:g=${(v.clarity ?? 3.5).toFixed(1)}`);
      filters.push('treble=g=2:f=11000');
      const rv = reverbFilterStr(0.14, 0.8);
      if (rv) filters.push(rv);
      return { filters, hasTail: true };
    },
  },
  {
    id: 'clear-voice',
    name: 'صوت واضح',
    category: 'ميكروفون',
    description: 'نقاء تام للكلام والشرح الصوتي',
    kind: 'filter',
    params: [
      { key: 'denoise', label: 'إزالة الضوضاء', min: 0, max: 1, step: 0.01, default: 0.4, unit: '%' },
      { key: 'clarity', label: 'وضوح الكلام', min: 0, max: 10, step: 0.5, default: 4.5, unit: 'dB' },
      { key: 'comp', label: 'ضغط المستوى', min: 0, max: 1, step: 0.01, default: 0.55, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 100,
      lp: (v) => 19000 - (v.denoise ?? 0.4) * 3500,
      bass: () => -2,
      presence: (v) => v.clarity ?? 4.5,
      air: () => 3,
      comp: (v) => v.comp ?? 0.55,
    }),
    toFfmpeg: (v) => {
      const dn = v.denoise ?? 0.4;
      const cmp = v.comp ?? 0.55;
      const filters: string[] = ['highpass=f=100', 'bass=g=-2:f=100'];
      if (dn > 0.02) filters.push(`afftdn=nr=${(6 + dn * 30).toFixed(1)}:nf=-40`);
      if (cmp > 0.02) filters.push(`acompressor=threshold=-22dB:ratio=${(1 + cmp * 4).toFixed(1)}`);
      filters.push(`equalizer=f=3600:width_type=q:w=1:g=${(v.clarity ?? 4.5).toFixed(1)}`);
      filters.push('treble=g=3:f=12000');
      return { filters };
    },
  },
  {
    id: 'phone',
    name: 'هاتف',
    category: 'تأثيرات',
    description: 'مكالمة هاتفية تقليدية',
    kind: 'filter',
    params: [
      { key: 'band', label: 'عرض النطاق', min: 1800, max: 5000, step: 100, default: 3200, unit: 'Hz' },
      { key: 'drive', label: 'تشويه', min: 0, max: 0.6, step: 0.01, default: 0.14, unit: '%' },
      { key: 'hiss', label: 'ضجيج خفيف', min: 0, max: 1, step: 0.01, default: 0.2, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 360,
      lp: (v) => v.band ?? 3200,
      bass: () => -10,
      mid: () => 6,
      air: () => -10,
      drive: (v) => (v.drive ?? 0.14) + (v.hiss ?? 0.2) * 0.08,
      comp: () => 0.65,
    }),
    toFfmpeg: (v) => {
      const filters = [
        'highpass=f=360',
        `lowpass=f=${Math.round(v.band ?? 3200)}`,
        'bass=g=-10:f=110',
        'equalizer=f=1100:width_type=q:w=1:g=6',
        'treble=g=-10:f=9000',
        'acompressor=threshold=-22dB:ratio=4',
      ];
      const drv = (v.drive ?? 0.14) + (v.hiss ?? 0.2) * 0.08;
      if (drv > 0.02) filters.push(`asoftclip=type=tanh:threshold=${Math.max(0.25, 1 - drv * 0.7).toFixed(2)}`);
      return { filters };
    },
  },
  {
    id: 'radio',
    name: 'راديو',
    category: 'تأثيرات',
    description: 'بث إذاعي كلاسيكي دافئ',
    kind: 'filter',
    params: [
      { key: 'band', label: 'عرض النطاق', min: 2200, max: 7000, step: 100, default: 4200, unit: 'Hz' },
      { key: 'drive', label: 'تشويه', min: 0, max: 0.6, step: 0.01, default: 0.12, unit: '%' },
      { key: 'hiss', label: 'ضجيج خفيف', min: 0, max: 1, step: 0.01, default: 0.25, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 220,
      lp: (v) => v.band ?? 4200,
      bass: () => -8,
      mid: () => 7,
      air: () => -8,
      drive: (v) => (v.drive ?? 0.12) + (v.hiss ?? 0.25) * 0.08,
      comp: () => 0.7,
    }),
    toFfmpeg: (v) => {
      const filters = [
        'highpass=f=220',
        `lowpass=f=${Math.round(v.band ?? 4200)}`,
        'bass=g=-8:f=110',
        'equalizer=f=1000:width_type=q:w=1:g=7',
        'treble=g=-8:f=10000',
        'acompressor=threshold=-22dB:ratio=4',
      ];
      const drv = (v.drive ?? 0.12) + (v.hiss ?? 0.25) * 0.08;
      if (drv > 0.02) filters.push(`asoftclip=type=tanh:threshold=${Math.max(0.25, 1 - drv * 0.7).toFixed(2)}`);
      return { filters };
    },
  },
  {
    id: 'vinyl',
    name: 'فينيل',
    category: 'موسيقى',
    description: 'طابع أسطوانات الفينيل الدافئة',
    kind: 'filter',
    params: [
      { key: 'band', label: 'عرض النطاق', min: 3500, max: 12000, step: 200, default: 6500, unit: 'Hz' },
      { key: 'drive', label: 'تشويه', min: 0, max: 0.6, step: 0.01, default: 0.22, unit: '%' },
      { key: 'hiss', label: 'ضجيج خفيف', min: 0, max: 1, step: 0.01, default: 0.3, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 60,
      lp: (v) => v.band ?? 6500,
      bass: () => 3,
      air: () => -6,
      drive: (v) => (v.drive ?? 0.22) + (v.hiss ?? 0.3) * 0.06,
      reverb: () => 0.15,
    }),
    toFfmpeg: (v) => {
      const filters = [
        'highpass=f=60',
        `lowpass=f=${Math.round(v.band ?? 6500)}`,
        'bass=g=3:f=100',
        'treble=g=-6:f=10000',
      ];
      const drv = (v.drive ?? 0.22) + (v.hiss ?? 0.3) * 0.06;
      if (drv > 0.02) filters.push(`asoftclip=type=tanh:threshold=${Math.max(0.2, 1 - drv * 0.75).toFixed(2)}`);
      filters.push(reverbFilterStr(0.15, 0.7));
      return { filters, hasTail: true };
    },
  },
  {
    id: 'electric-guitar',
    name: 'غيتار كهربائي',
    category: 'موسيقى',
    description: 'تشويه قوي وحضور روك حاد',
    kind: 'filter',
    params: [
      { key: 'drive', label: 'تشويه', min: 0.1, max: 1, step: 0.01, default: 0.58, unit: '%' },
      { key: 'tone', label: 'نغمة', min: 2500, max: 16000, step: 200, default: 7500, unit: 'Hz' },
      { key: 'level', label: 'مستوى', min: 0.3, max: 1.4, step: 0.05, default: 0.85, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      drive: (v) => v.drive ?? 0.58,
      lp: (v) => v.tone ?? 7500,
      bass: () => 3,
      mid: () => 2.5,
      gain: (v) => v.level ?? 0.85,
    }),
    toFfmpeg: (v) => {
      const drv = v.drive ?? 0.58;
      return {
        filters: [
          'bass=g=3:f=100',
          'equalizer=f=950:width_type=q:w=1:g=2.5',
          `asoftclip=type=tanh:threshold=${Math.max(0.1, 1 - drv * 0.82).toFixed(2)}:output=${(1 + drv * 0.4).toFixed(2)}`,
          `lowpass=f=${Math.round(v.tone ?? 7500)}`,
          `volume=${(v.level ?? 0.85).toFixed(2)}`,
        ],
      };
    },
  },
  {
    id: 'chorus',
    name: 'كورس',
    category: 'موسيقى',
    description: 'تعدد أصوات وعرض مجسم دافئ',
    kind: 'filter',
    params: [
      { key: 'speed', label: 'سرعة', min: 0.3, max: 4, step: 0.1, default: 1.2, unit: 'Hz' },
      { key: 'depth', label: 'عمق', min: 0, max: 1, step: 0.01, default: 0.65, unit: '%' },
      { key: 'mix', label: 'مزج', min: 0, max: 1, step: 0.01, default: 0.78, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      chorus: (v) => ({ mix: (v.mix ?? 0.78) * (0.4 + (v.depth ?? 0.65) * 0.6), rate: v.speed ?? 1.2 }),
      reverb: () => 0.18,
    }),
    toFfmpeg: (v) => {
      const mix = v.mix ?? 0.78;
      const spd = v.speed ?? 1.2;
      return {
        filters: [
          `chorus=0.55:${(0.35 + mix * 0.55).toFixed(2)}:35|52:0.42|0.32:0.25|0.35:${spd.toFixed(2)}|${(spd * 1.35).toFixed(2)}`,
          reverbFilterStr(0.18, 0.8),
        ],
        hasTail: true,
      };
    },
  },
  {
    id: 'flanger',
    name: 'فلانجر',
    category: 'تأثيرات',
    description: 'تموّج نفاث متحرك',
    kind: 'filter',
    params: [
      { key: 'speed', label: 'سرعة', min: 0.1, max: 3, step: 0.05, default: 0.6, unit: 'Hz' },
      { key: 'depth', label: 'عمق', min: 0.5, max: 8, step: 0.1, default: 4, unit: 'ms' },
      { key: 'mix', label: 'مزج', min: 0, max: 1, step: 0.01, default: 0.8, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      flange: (v) => ({ mix: v.mix ?? 0.8, rate: v.speed ?? 0.6, depthMs: v.depth ?? 4 }),
    }),
    toFfmpeg: (v) => {
      const mix = v.mix ?? 0.8;
      return {
        filters: [
          `flanger=delay=2:depth=${(v.depth ?? 4).toFixed(2)}:regen=${Math.round(mix * 65)}:width=${Math.round(40 + mix * 55)}:speed=${(v.speed ?? 0.6).toFixed(2)}`,
        ],
      };
    },
  },
  {
    id: 'tremolo',
    name: 'ترمولو',
    category: 'موسيقى',
    description: 'نبض واهتزاز إيقاعي في الشدة',
    kind: 'filter',
    params: [
      { key: 'speed', label: 'سرعة', min: 0.5, max: 15, step: 0.1, default: 6, unit: 'Hz' },
      { key: 'depth', label: 'عمق', min: 0, max: 1, step: 0.01, default: 0.65, unit: '%' },
      { key: 'mix', label: 'مزج', min: 0, max: 1, step: 0.01, default: 0.9, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      trem: (v) => ({ depth: (v.depth ?? 0.65) * (v.mix ?? 0.9), rate: v.speed ?? 6 }),
    }),
    toFfmpeg: (v) => ({
      filters: [
        `tremolo=f=${(v.speed ?? 6).toFixed(2)}:d=${Math.min(1, (v.depth ?? 0.65) * (v.mix ?? 0.9)).toFixed(2)}`,
      ],
    }),
  },
  {
    id: 'deep-dub',
    name: 'ديب دَب',
    category: 'قاعات',
    description: 'صدى متكرر وعميق بإيقاع ممدود',
    kind: 'filter',
    params: [
      { key: 'delay', label: 'تأخير', min: 0.15, max: 1, step: 0.01, default: 0.48, unit: 'ث' },
      { key: 'repeat', label: 'تكرار', min: 0.1, max: 0.85, step: 0.01, default: 0.62, unit: '%' },
      { key: 'mix', label: 'مزج', min: 0, max: 1, step: 0.01, default: 0.5, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      echo: (v) => ({ mix: v.mix ?? 0.5, delay: v.delay ?? 0.48, fb: v.repeat ?? 0.62 }),
      reverb: () => 0.28,
      bass: () => 3,
    }),
    toFfmpeg: (v) => ({
      filters: [
        'bass=g=3:f=100',
        echoFilterStr(v.mix ?? 0.5, v.delay ?? 0.48, v.repeat ?? 0.62),
        reverbFilterStr(0.28, 1.0),
      ].filter(Boolean),
      hasTail: true,
    }),
  },
  {
    id: 'slapback',
    name: 'صدى سريع',
    category: 'قاعات',
    description: 'ارتداد فوري متقارب للمقاطع السريعة',
    kind: 'filter',
    params: [
      { key: 'delay', label: 'تأخير', min: 0.05, max: 0.25, step: 0.01, default: 0.12, unit: 'ث' },
      { key: 'repeat', label: 'تكرار', min: 0, max: 0.5, step: 0.01, default: 0.15, unit: '%' },
      { key: 'mix', label: 'مزج', min: 0, max: 1, step: 0.01, default: 0.4, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      echo: (v) => ({ mix: v.mix ?? 0.4, delay: v.delay ?? 0.12, fb: v.repeat ?? 0.15 }),
    }),
    toFfmpeg: (v) => ({
      filters: [echoFilterStr(v.mix ?? 0.4, v.delay ?? 0.12, v.repeat ?? 0.15)].filter(Boolean),
      hasTail: true,
    }),
  },
  {
    id: 'reverent-recitation',
    name: 'تلاوة خاشعة',
    category: 'ميكروفون',
    description: 'نقاء روحاني مع قاعة ناعمة وصدى هادئ',
    badge: 'diamond',
    kind: 'filter',
    params: [
      { key: 'space', label: 'رحابة المكان', min: 0, max: 1, step: 0.01, default: 0.56, unit: '%' },
      { key: 'clarity', label: 'نقاء الصوت', min: 0, max: 1, step: 0.01, default: 0.45, unit: '%' },
      { key: 'tail', label: 'امتداد الصدى', min: 0, max: 0.6, step: 0.01, default: 0.2, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 85,
      bass: () => 2,
      presence: (v) => 1 + (v.clarity ?? 0.45) * 4,
      air: () => 2.5,
      comp: (v) => v.clarity ?? 0.45,
      reverb: (v) => v.space ?? 0.56,
      echo: (v) => ({ mix: v.tail ?? 0.2, delay: 0.34, fb: 0.28 }),
    }),
    toFfmpeg: (v) => {
      const sp = v.space ?? 0.56;
      const cl = v.clarity ?? 0.45;
      const tl = v.tail ?? 0.2;
      const filters = [
        'highpass=f=85',
        'bass=g=2:f=100',
        `equalizer=f=3600:width_type=q:w=1:g=${(1 + cl * 4).toFixed(1)}`,
        'treble=g=2.5:f=11000',
        `acompressor=threshold=-22dB:ratio=${(1 + cl * 3).toFixed(1)}`,
        echoFilterStr(tl, 0.34, 0.28),
        reverbFilterStr(sp, 1.1),
      ].filter(Boolean);
      return { filters, hasTail: sp > 0 || tl > 0 };
    },
  },
  {
    id: 'shilat-epic',
    name: 'شيلات وحماس',
    category: 'زوامل وشيلات',
    description: 'حضور قوي واتساع مع صدى متوازن',
    badge: 'جديد',
    kind: 'filter',
    params: [
      { key: 'bass', label: 'قوة الجهير', min: 0, max: 10, step: 0.5, default: 5, unit: 'dB' },
      { key: 'wide', label: 'اتساع الصوت', min: 0, max: 1, step: 0.01, default: 0.25, unit: '%' },
      { key: 'echo', label: 'صدى الحفل', min: 0, max: 1, step: 0.01, default: 0.45, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 80,
      bass: (v) => v.bass ?? 5,
      presence: () => 4,
      air: () => 3,
      comp: () => 0.65,
      chorus: (v) => ({ mix: v.wide ?? 0.25, rate: 1.0 }),
      echo: (v) => ({ mix: (v.echo ?? 0.45) * 0.6, delay: 0.28, fb: 0.36 }),
      reverb: (v) => (v.echo ?? 0.45) * 0.9,
    }),
    toFfmpeg: (v) => {
      const wide = v.wide ?? 0.25;
      const ec = v.echo ?? 0.45;
      const filters = [
        'highpass=f=80',
        `bass=g=${(v.bass ?? 5).toFixed(1)}:f=90`,
        'equalizer=f=3600:width_type=q:w=1:g=4',
        'treble=g=3:f=12000',
        'acompressor=threshold=-20dB:ratio=4',
        wide > 0.02 ? `chorus=0.55:${(0.35 + wide * 0.5).toFixed(2)}:35|52:0.4|0.3:0.25|0.35:1|1.4` : '',
        echoFilterStr(ec * 0.6, 0.28, 0.36),
        reverbFilterStr(ec * 0.9, 1.05),
      ].filter(Boolean);
      return { filters, hasTail: ec > 0 };
    },
  },
  {
    id: 'spiritual-nasheed',
    name: 'نشيد روحاني',
    category: 'زوامل وشيلات',
    description: 'طبقات ناعمة وعمق صوتي متسع',
    kind: 'filter',
    params: [
      { key: 'layers', label: 'طبقات الصوت', min: 0, max: 1, step: 0.01, default: 0.32, unit: '%' },
      { key: 'hall', label: 'حجم القاعة', min: 0, max: 1, step: 0.01, default: 0.6, unit: '%' },
      { key: 'shine', label: 'إشراق', min: 0, max: 8, step: 0.5, default: 3.5, unit: 'dB' },
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 85,
      bass: () => 2.5,
      presence: () => 3,
      air: (v) => v.shine ?? 3.5,
      comp: () => 0.5,
      chorus: (v) => ({ mix: v.layers ?? 0.32, rate: 0.9 }),
      reverb: (v) => v.hall ?? 0.6,
      echo: () => ({ mix: 0.2, delay: 0.38, fb: 0.32 }),
    }),
    toFfmpeg: (v) => {
      const ly = v.layers ?? 0.32;
      const hl = v.hall ?? 0.6;
      return {
        filters: [
          'highpass=f=85',
          'bass=g=2.5:f=100',
          'equalizer=f=3400:width_type=q:w=1:g=3',
          `treble=g=${(v.shine ?? 3.5).toFixed(1)}:f=11000`,
          'acompressor=threshold=-22dB:ratio=3.5',
          ly > 0.02 ? `chorus=0.55:${(0.35 + ly * 0.5).toFixed(2)}:35|52:0.4|0.3:0.25|0.35:0.9|1.3` : '',
          echoFilterStr(0.2, 0.38, 0.32),
          reverbFilterStr(hl, 1.1),
        ].filter(Boolean),
        hasTail: true,
      };
    },
  },
  {
    id: 'mosque-echo',
    name: 'صدى المسجد',
    category: 'قاعات',
    description: 'انعكاس معماري مهيب وواسع',
    badge: 'diamond',
    kind: 'filter',
    params: [
      { key: 'size', label: 'حجم الصحن', min: 0.6, max: 1.8, step: 0.05, default: 1.35, unit: 'x' },
      { key: 'tail', label: 'تكرار ناعم', min: 0, max: 0.75, step: 0.01, default: 0.42, unit: '%' },
      { key: 'clarity', label: 'وضوح', min: -4, max: 8, step: 0.5, default: 2.5, unit: 'dB' },
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 85,
      bass: () => 2,
      presence: (v) => v.clarity ?? 2.5,
      comp: () => 0.45,
      reverb: () => 0.78,
      echo: (v) => ({ mix: 0.3, delay: 0.44, fb: v.tail ?? 0.42 }),
    }),
    toFfmpeg: (v) => ({
      filters: [
        'highpass=f=85',
        'bass=g=2:f=100',
        `equalizer=f=3400:width_type=q:w=1:g=${(v.clarity ?? 2.5).toFixed(1)}`,
        echoFilterStr(0.3, 0.44, v.tail ?? 0.42),
        reverbFilterStr(0.78, v.size ?? 1.35),
      ].filter(Boolean),
      hasTail: true,
    }),
  },
  {
    id: 'pro-podcast',
    name: 'بودكاست',
    category: 'ميكروفون',
    description: 'عزل ضجيج ودفء مذيعي البودكاست',
    kind: 'filter',
    params: [
      { key: 'denoise', label: 'عزل الضجيج', min: 0, max: 1, step: 0.01, default: 0.45, unit: '%' },
      { key: 'warmth', label: 'دفء الصوت', min: -4, max: 8, step: 0.5, default: 3, unit: 'dB' },
      { key: 'level', label: 'توازن المستوى', min: 0, max: 1, step: 0.01, default: 0.7, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 90,
      lp: (v) => 19000 - (v.denoise ?? 0.45) * 4000,
      bass: (v) => v.warmth ?? 3,
      presence: () => 3,
      comp: (v) => v.level ?? 0.7,
    }),
    toFfmpeg: (v) => {
      const dn = v.denoise ?? 0.45;
      const lvl = v.level ?? 0.7;
      return {
        filters: [
          'highpass=f=90',
          dn > 0.02 ? `afftdn=nr=${(6 + dn * 30).toFixed(1)}:nf=-40` : '',
          `bass=g=${(v.warmth ?? 3).toFixed(1)}:f=110`,
          'equalizer=f=3600:width_type=q:w=1:g=3',
          lvl > 0.02 ? `acompressor=threshold=-22dB:ratio=${(1 + lvl * 4).toFixed(1)}` : '',
          lvl > 0.4 ? 'loudnorm=I=-16:TP=-1.5:LRA=11' : '',
        ].filter(Boolean),
      };
    },
  },
  {
    id: 'news-anchor',
    name: 'مذيع أخبار',
    category: 'ميكروفون',
    description: 'حضور صوتي حازم ونقي',
    kind: 'filter',
    params: [
      { key: 'presence', label: 'حضور الصوت', min: 0, max: 8, step: 0.5, default: 4, unit: 'dB' },
      { key: 'punch', label: 'حزم النطق', min: 0, max: 8, step: 0.5, default: 4, unit: 'dB' },
      { key: 'comp', label: 'ضغط', min: 0, max: 1, step: 0.01, default: 0.75, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 95,
      bass: (v) => v.punch ?? 4,
      presence: (v) => v.presence ?? 4,
      comp: (v) => v.comp ?? 0.75,
      gain: () => 1.08,
    }),
    toFfmpeg: (v) => ({
      filters: [
        'highpass=f=95',
        `bass=g=${(v.punch ?? 4).toFixed(1)}:f=100`,
        `equalizer=f=3500:width_type=q:w=1:g=${(v.presence ?? 4).toFixed(1)}`,
        `acompressor=threshold=-20dB:ratio=${(1 + (v.comp ?? 0.75) * 4).toFixed(1)}`,
        'loudnorm=I=-16:TP=-1.5:LRA=11',
      ],
    }),
  },
  {
    id: 'documentary',
    name: 'تعليق وثائقي',
    category: 'أصوات مميزة',
    description: 'عمق سينمائي رصين للسرد الوثائقي',
    kind: 'filter',
    params: [
      { key: 'depth', label: 'عمق الصوت', min: -6, max: 2, step: 0.5, default: -1.5, unit: 'نغمة' },
      { key: 'warmth', label: 'دفء', min: 0, max: 10, step: 0.5, default: 5, unit: 'dB' },
      { key: 'space', label: 'مساحة خفيفة', min: 0, max: 0.5, step: 0.01, default: 0.14, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      playback: (v) => ({ speed: 1, pitchSemitones: v.depth ?? -1.5 }),
      hp: () => 75,
      bass: (v) => v.warmth ?? 5,
      presence: () => 2.5,
      comp: () => 0.65,
      reverb: (v) => v.space ?? 0.14,
    }),
    toFfmpeg: (v, ctx) => ({
      filters: [
        'highpass=f=75',
        `bass=g=${(v.warmth ?? 5).toFixed(1)}:f=95`,
        'equalizer=f=3200:width_type=q:w=1:g=2.5',
        'acompressor=threshold=-22dB:ratio=4',
        ...buildPitchFilters(v.depth ?? -1.5, ctx),
        reverbFilterStr(v.space ?? 0.14, 0.8),
      ].filter(Boolean),
      hasTail: (v.space ?? 0.14) > 0.02,
    }),
  },
  {
    id: 'night-story',
    name: 'سرد ليلي',
    category: 'ميكروفون',
    description: 'قريب وهادئ ومريح للأذن',
    kind: 'filter',
    params: [
      { key: 'softness', label: 'نعومة', min: 7000, max: 18000, step: 500, default: 12500, unit: 'Hz' },
      { key: 'denoise', label: 'عزل الضجيج', min: 0, max: 1, step: 0.01, default: 0.5, unit: '%' },
      { key: 'warmth', label: 'دفء', min: 0, max: 8, step: 0.5, default: 4, unit: 'dB' },
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 80,
      lp: (v) => v.softness ?? 12500,
      bass: (v) => v.warmth ?? 4,
      presence: () => 2,
      comp: () => 0.55,
      reverb: () => 0.15,
    }),
    toFfmpeg: (v) => ({
      filters: [
        'highpass=f=80',
        `afftdn=nr=${(6 + (v.denoise ?? 0.5) * 30).toFixed(1)}:nf=-40`,
        `bass=g=${(v.warmth ?? 4).toFixed(1)}:f=100`,
        'equalizer=f=3200:width_type=q:w=1:g=2',
        `lowpass=f=${Math.round(v.softness ?? 12500)}`,
        'acompressor=threshold=-24dB:ratio=3.5',
        reverbFilterStr(0.15, 0.7),
      ],
      hasTail: true,
    }),
  },
  {
    id: 'fm-broadcast',
    name: 'إذاعة FM',
    category: 'ميكروفون',
    description: 'لمعة وضغط البث الإذاعي المحترف',
    kind: 'filter',
    params: [
      { key: 'shine', label: 'بريق الإذاعة', min: 0, max: 8, step: 0.5, default: 3, unit: 'dB' },
      { key: 'comp', label: 'ضغط قوي', min: 0, max: 1, step: 0.01, default: 0.85, unit: '%' },
      { key: 'warmth', label: 'دفء', min: 0, max: 8, step: 0.5, default: 4.5, unit: 'dB' },
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 90,
      bass: (v) => v.warmth ?? 4.5,
      presence: (v) => v.shine ?? 3,
      comp: (v) => v.comp ?? 0.85,
      drive: () => 0.05,
    }),
    toFfmpeg: (v) => ({
      filters: [
        'highpass=f=90',
        `bass=g=${(v.warmth ?? 4.5).toFixed(1)}:f=100`,
        `equalizer=f=3600:width_type=q:w=1:g=${(v.shine ?? 3).toFixed(1)}`,
        `acompressor=threshold=-18dB:ratio=${(1 + (v.comp ?? 0.85) * 5).toFixed(1)}`,
        'loudnorm=I=-15:TP=-1.2:LRA=9',
      ],
    }),
  },
  {
    id: 'whisper',
    name: 'همس قريب',
    category: 'أصوات مميزة',
    description: 'قريب ناعم وخفيف الهمس',
    kind: 'filter',
    params: [
      { key: 'air', label: 'قرب الهمس', min: 0, max: 10, step: 0.5, default: 7, unit: 'dB' },
      { key: 'soft', label: 'نعومة', min: 0, max: 1, step: 0.01, default: 0.6, unit: '%' },
      { key: 'tame', label: 'خفوت الحدة', min: -10, max: 0, step: 0.5, default: -6, unit: 'dB' },
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 140,
      bass: (v) => v.tame ?? -6,
      presence: (v) => (v.air ?? 7) * 0.7,
      air: (v) => v.air ?? 7,
      comp: (v) => v.soft ?? 0.6,
      gain: () => 1.25,
    }),
    toFfmpeg: (v) => ({
      filters: [
        'highpass=f=140',
        `bass=g=${(v.tame ?? -6).toFixed(1)}:f=120`,
        `equalizer=f=3600:width_type=q:w=1:g=${((v.air ?? 7) * 0.7).toFixed(1)}`,
        `treble=g=${(v.air ?? 7).toFixed(1)}:f=12000`,
        `acompressor=threshold=-22dB:ratio=${(1 + (v.soft ?? 0.6) * 4).toFixed(1)}`,
        'volume=1.25',
      ],
    }),
  },
  {
    id: 'deep-male',
    name: 'صوت رخيم',
    category: 'أصوات مميزة',
    description: 'ثقل وعمق ذكوري فخم',
    kind: 'filter',
    params: [
      { key: 'pitch', label: 'ثقل النغمة', min: -10, max: 0, step: 0.5, default: -4, unit: 'نغمة' },
      { key: 'bass', label: 'عمق الجهير', min: 0, max: 12, step: 0.5, default: 7, unit: 'dB' },
      { key: 'warmth', label: 'دفء', min: -4, max: 6, step: 0.5, default: 2, unit: 'dB' },
    ],
    toWebAudio: createRichWebAudio({
      playback: (v) => ({ speed: 1, pitchSemitones: v.pitch ?? -4 }),
      bass: (v) => v.bass ?? 7,
      mid: (v) => v.warmth ?? 2,
      air: () => -3,
    }),
    toFfmpeg: (v, ctx) => ({
      filters: [
        `bass=g=${(v.bass ?? 7).toFixed(1)}:f=95`,
        `equalizer=f=350:width_type=q:w=1:g=${(v.warmth ?? 2).toFixed(1)}`,
        'treble=g=-3:f=11000',
        ...buildPitchFilters(v.pitch ?? -4, ctx),
      ],
    }),
  },
  {
    id: 'high-bright',
    name: 'صوت حاد',
    category: 'أصوات مميزة',
    description: 'رفع الطبقة الصوتية بخفّة وإشراق',
    kind: 'filter',
    params: [
      { key: 'pitch', label: 'ارتفاع النغمة', min: 0, max: 10, step: 0.5, default: 5, unit: 'نغمة' },
      { key: 'shine', label: 'إشراق', min: 0, max: 10, step: 0.5, default: 4, unit: 'dB' },
      { key: 'light', label: 'خفّة', min: -10, max: 0, step: 0.5, default: -5, unit: 'dB' },
    ],
    toWebAudio: createRichWebAudio({
      playback: (v) => ({ speed: 1, pitchSemitones: v.pitch ?? 5 }),
      bass: (v) => v.light ?? -5,
      presence: (v) => v.shine ?? 4,
      air: (v) => v.shine ?? 4,
    }),
    toFfmpeg: (v, ctx) => ({
      filters: [
        `bass=g=${(v.light ?? -5).toFixed(1)}:f=100`,
        `equalizer=f=3600:width_type=q:w=1:g=${(v.shine ?? 4).toFixed(1)}`,
        `treble=g=${(v.shine ?? 4).toFixed(1)}:f=12000`,
        ...buildPitchFilters(v.pitch ?? 5, ctx),
      ],
    }),
  },
  {
    id: 'kid-playful',
    name: 'صوت طفل',
    category: 'أصوات مميزة',
    description: 'نغمة عالية ومرحة',
    kind: 'filter',
    params: [
      { key: 'pitch', label: 'ارتفاع النغمة', min: 2, max: 12, step: 0.5, default: 6.5, unit: 'نغمة' },
      { key: 'speed', label: 'مرح وخفّة', min: 1, max: 1.3, step: 0.02, default: 1.08, unit: 'x' },
      { key: 'wide', label: 'اتساع', min: 0, max: 0.6, step: 0.01, default: 0.2, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      playback: (v) => ({ speed: v.speed ?? 1.08, pitchSemitones: v.pitch ?? 6.5 }),
      bass: () => -6,
      presence: () => 4,
      chorus: (v) => ({ mix: v.wide ?? 0.2, rate: 1.2 }),
    }),
    toFfmpeg: (v, ctx) => {
      const spd = v.speed ?? 1.08;
      const wide = v.wide ?? 0.2;
      const filters = [
        'bass=g=-6:f=100',
        'equalizer=f=3600:width_type=q:w=1:g=4',
        Math.abs(spd - 1) > 0.01 ? `asetrate=${Math.round(ctx.sampleRate * spd)},aresample=${ctx.sampleRate}` : '',
        ...buildPitchFilters(v.pitch ?? 6.5, ctx),
        wide > 0.02 ? `chorus=0.55:${(0.35 + wide * 0.5).toFixed(2)}:35|52:0.4|0.3:0.25|0.35:1.2|1.6` : '',
      ].filter(Boolean);
      return { filters };
    },
  },
  {
    id: 'demon-monster',
    name: 'وحش عميق',
    category: 'أصوات مميزة',
    description: 'صوت خشن وثقيل ومهيب',
    kind: 'filter',
    params: [
      { key: 'pitch', label: 'عمق مخيف', min: -12, max: -2, step: 0.5, default: -7, unit: 'نغمة' },
      { key: 'grit', label: 'خشونة', min: 0, max: 0.8, step: 0.01, default: 0.38, unit: '%' },
      { key: 'dark', label: 'صدى مظلم', min: 0, max: 1, step: 0.01, default: 0.4, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      playback: (v) => ({ speed: 1, pitchSemitones: v.pitch ?? -7 }),
      bass: () => 9,
      drive: (v) => v.grit ?? 0.38,
      reverb: (v) => v.dark ?? 0.4,
    }),
    toFfmpeg: (v, ctx) => {
      const grit = v.grit ?? 0.38;
      const dark = v.dark ?? 0.4;
      return {
        filters: [
          'bass=g=9:f=95',
          ...buildPitchFilters(v.pitch ?? -7, ctx),
          grit > 0.02 ? `asoftclip=type=tanh:threshold=${Math.max(0.15, 1 - grit * 0.8).toFixed(2)}` : '',
          reverbFilterStr(dark, 1.1),
        ].filter(Boolean),
        hasTail: dark > 0.05,
      };
    },
  },
  {
    id: 'alien-space',
    name: 'كائن فضائي',
    category: 'أصوات مميزة',
    description: 'رنين فضائي وتموّج غريب',
    badge: 'جديد',
    kind: 'filter',
    params: [
      { key: 'wave', label: 'تموّج فضائي', min: 0, max: 1, step: 0.01, default: 0.75, unit: '%' },
      { key: 'freq', label: 'رنين آلي', min: 80, max: 380, step: 5, default: 220, unit: 'Hz' },
      { key: 'space', label: 'صدى الفضاء', min: 0, max: 1, step: 0.01, default: 0.45, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      flange: (v) => ({ mix: v.wave ?? 0.75, rate: 0.9, depthMs: 5 }),
      robot: (v) => ({ mix: 0.38, freq: v.freq ?? 220 }),
      reverb: (v) => v.space ?? 0.45,
    }),
    toFfmpeg: (v) => {
      const wv = v.wave ?? 0.75;
      const sp = v.space ?? 0.45;
      return {
        filters: [
          `flanger=delay=2:depth=5:regen=${Math.round(wv * 65)}:width=75:speed=0.9`,
          reverbFilterStr(sp, 1.2),
        ].filter(Boolean),
        robot: { mix: 0.38, freq: v.freq ?? 220 },
        hasTail: sp > 0.05,
      };
    },
  },
  {
    id: 'megaphone',
    name: 'مكبّر صوت',
    category: 'تأثيرات',
    description: 'مكبّر صوت ميداني بحدة واضحة',
    kind: 'filter',
    params: [
      { key: 'bite', label: 'حدّة المكبّر', min: 0, max: 10, step: 0.5, default: 7, unit: 'dB' },
      { key: 'drive', label: 'تشويه', min: 0, max: 0.7, step: 0.01, default: 0.3, unit: '%' },
      { key: 'band', label: 'نطاق ضيق', min: 2200, max: 5500, step: 100, default: 3800, unit: 'Hz' },
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 380,
      lp: (v) => v.band ?? 3800,
      bass: () => -10,
      mid: (v) => v.bite ?? 7,
      drive: (v) => v.drive ?? 0.3,
      comp: () => 0.75,
    }),
    toFfmpeg: (v) => ({
      filters: [
        'highpass=f=380',
        `lowpass=f=${Math.round(v.band ?? 3800)}`,
        'bass=g=-10:f=120',
        `equalizer=f=1400:width_type=q:w=1:g=${(v.bite ?? 7).toFixed(1)}`,
        'acompressor=threshold=-18dB:ratio=5',
        `asoftclip=type=tanh:threshold=${Math.max(0.2, 1 - (v.drive ?? 0.3) * 0.8).toFixed(2)}`,
      ],
    }),
  },
  {
    id: 'stage-live',
    name: 'مسرح حي',
    category: 'قاعات',
    description: 'مسرح مفتوح وحيوية عالية',
    kind: 'filter',
    params: [
      { key: 'width', label: 'اتساع المسرح', min: 0.5, max: 1.5, step: 0.05, default: 1.0, unit: 'x' },
      { key: 'reverb', label: 'تجاوب القاعة', min: 0, max: 1, step: 0.01, default: 0.45, unit: '%' },
      { key: 'spark', label: 'حيوية', min: 0, max: 6, step: 0.5, default: 2.5, unit: 'dB' },
    ],
    toWebAudio: createRichWebAudio({
      bass: () => 2,
      presence: (v) => v.spark ?? 2.5,
      air: (v) => v.spark ?? 2.5,
      reverb: (v) => v.reverb ?? 0.45,
      echo: () => ({ mix: 0.16, delay: 0.15, fb: 0.2 }),
    }),
    toFfmpeg: (v) => ({
      filters: [
        'bass=g=2:f=100',
        `equalizer=f=3600:width_type=q:w=1:g=${(v.spark ?? 2.5).toFixed(1)}`,
        `treble=g=${(v.spark ?? 2.5).toFixed(1)}:f=12000`,
        echoFilterStr(0.16, 0.15, 0.2),
        reverbFilterStr(v.reverb ?? 0.45, v.width ?? 1.0),
      ].filter(Boolean),
      hasTail: true,
    }),
  },
  {
    id: 'live-concert',
    name: 'حفلة جماهيرية',
    category: 'موسيقى',
    description: 'طاقة مدرّج كبير وإشراق حي',
    kind: 'filter',
    params: [
      { key: 'bass', label: 'طاقة الجهير', min: 0, max: 10, step: 0.5, default: 5.5, unit: 'dB' },
      { key: 'stadium', label: 'اتساع المدرّج', min: 0, max: 1, step: 0.01, default: 0.62, unit: '%' },
      { key: 'shine', label: 'لمعة', min: 0, max: 8, step: 0.5, default: 4, unit: 'dB' },
    ],
    toWebAudio: createRichWebAudio({
      bass: (v) => v.bass ?? 5.5,
      presence: (v) => v.shine ?? 4,
      air: (v) => v.shine ?? 4,
      chorus: () => ({ mix: 0.24, rate: 1.0 }),
      reverb: (v) => v.stadium ?? 0.62,
      echo: () => ({ mix: 0.22, delay: 0.26, fb: 0.28 }),
    }),
    toFfmpeg: (v) => ({
      filters: [
        `bass=g=${(v.bass ?? 5.5).toFixed(1)}:f=90`,
        `equalizer=f=3600:width_type=q:w=1:g=${(v.shine ?? 4).toFixed(1)}`,
        `treble=g=${(v.shine ?? 4).toFixed(1)}:f=12000`,
        'chorus=0.55:0.48:35|52:0.4|0.3:0.25|0.35:1|1.3',
        echoFilterStr(0.22, 0.26, 0.28),
        reverbFilterStr(v.stadium ?? 0.62, 1.25),
      ].filter(Boolean),
      hasTail: true,
    }),
  },
  {
    id: 'cinematic',
    name: 'سينمائي',
    category: 'قاعات',
    description: 'ضخامة ملحمية وصوت سينمائي',
    badge: 'diamond',
    kind: 'filter',
    params: [
      { key: 'scale', label: 'ضخامة', min: 0, max: 1, step: 0.01, default: 0.72, unit: '%' },
      { key: 'bass', label: 'عمق درامي', min: 0, max: 12, step: 0.5, default: 7.5, unit: 'dB' },
      { key: 'slow', label: 'بطء طفيف', min: 0.85, max: 1, step: 0.01, default: 0.96, unit: 'x' },
    ],
    toWebAudio: createRichWebAudio({
      playback: (v) => ({ speed: v.slow ?? 0.96, pitchSemitones: -1 }),
      bass: (v) => v.bass ?? 7.5,
      air: () => 2,
      reverb: (v) => v.scale ?? 0.72,
    }),
    toFfmpeg: (v, ctx) => {
      const slow = v.slow ?? 0.96;
      return {
        filters: [
          `bass=g=${(v.bass ?? 7.5).toFixed(1)}:f=90`,
          'treble=g=2:f=11000',
          Math.abs(slow - 1) > 0.005 ? `asetrate=${Math.round(ctx.sampleRate * slow)},aresample=${ctx.sampleRate}` : '',
          ...buildPitchFilters(-1, ctx),
          reverbFilterStr(v.scale ?? 0.72, 1.35),
        ].filter(Boolean),
        hasTail: true,
      };
    },
  },
  {
    id: 'pop-vocal',
    name: 'غناء بوب',
    category: 'موسيقى',
    description: 'لمعة عصرية واضحة للأغاني',
    badge: 'جديد',
    kind: 'filter',
    params: [
      { key: 'shine', label: 'لمعة الصوت', min: 0, max: 8, step: 0.5, default: 4.5, unit: 'dB' },
      { key: 'wide', label: 'اتساع', min: 0, max: 0.7, step: 0.01, default: 0.24, unit: '%' },
      { key: 'echo', label: 'صدى خفيف', min: 0, max: 0.6, step: 0.01, default: 0.24, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 90,
      bass: () => 3,
      mid: () => -1.5,
      presence: (v) => v.shine ?? 4.5,
      air: (v) => v.shine ?? 4.5,
      comp: () => 0.65,
      chorus: (v) => ({ mix: v.wide ?? 0.24, rate: 1.0 }),
      reverb: () => 0.3,
      echo: (v) => ({ mix: v.echo ?? 0.24, delay: 0.22, fb: 0.24 }),
    }),
    toFfmpeg: (v) => {
      const sh = v.shine ?? 4.5;
      const wd = v.wide ?? 0.24;
      const ec = v.echo ?? 0.24;
      return {
        filters: [
          'highpass=f=90',
          'bass=g=3:f=100',
          'equalizer=f=910:width_type=q:w=1:g=-1.5',
          `equalizer=f=3600:width_type=q:w=1:g=${sh.toFixed(1)}`,
          `treble=g=${sh.toFixed(1)}:f=12000`,
          'acompressor=threshold=-20dB:ratio=4',
          wd > 0.02 ? `chorus=0.55:${(0.35 + wd * 0.5).toFixed(2)}:35|52:0.4|0.3:0.25|0.35:1|1.4` : '',
          echoFilterStr(ec, 0.22, 0.24),
          reverbFilterStr(0.3, 0.95),
        ].filter(Boolean),
        hasTail: true,
      };
    },
  },
  {
    id: 'lofi-warm',
    name: 'لو فاي دافئ',
    category: 'موسيقى',
    description: 'نغمة دافئة مريحة للموسيقى الهادئة',
    kind: 'filter',
    params: [
      { key: 'warmth', label: 'دفء قديم', min: 3500, max: 14000, step: 250, default: 8000, unit: 'Hz' },
      { key: 'soft', label: 'نعومة', min: 0, max: 0.4, step: 0.01, default: 0.12, unit: '%' },
      { key: 'echo', label: 'صدى خفيف', min: 0, max: 0.7, step: 0.01, default: 0.32, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      lp: (v) => v.warmth ?? 8000,
      bass: () => 4,
      air: () => -4,
      drive: (v) => v.soft ?? 0.12,
      chorus: () => ({ mix: 0.18, rate: 0.6 }),
      reverb: (v) => v.echo ?? 0.32,
    }),
    toFfmpeg: (v) => ({
      filters: [
        'bass=g=4:f=100',
        'treble=g=-4:f=10000',
        `lowpass=f=${Math.round(v.warmth ?? 8000)}`,
        `asoftclip=type=tanh:threshold=${Math.max(0.3, 1 - (v.soft ?? 0.12) * 0.7).toFixed(2)}`,
        'chorus=0.55:0.42:35|52:0.4|0.3:0.25|0.35:0.6|0.9',
        reverbFilterStr(v.echo ?? 0.32, 0.9),
      ],
      hasTail: true,
    }),
  },
  {
    id: 'spatial-8d',
    name: 'طواف 8D',
    category: 'تأثيرات',
    description: 'إحساس محيطي غامر بعمق ثلاثي الأبعاد',
    badge: 'جديد',
    kind: 'filter',
    params: [
      { key: 'speed', label: 'سرعة الطواف', min: 0.2, max: 2.5, step: 0.05, default: 0.6, unit: 'Hz' },
      { key: 'wide', label: 'اتساع', min: 0, max: 0.8, step: 0.01, default: 0.35, unit: '%' },
      { key: 'hall', label: 'عمق القاعة', min: 0, max: 1, step: 0.01, default: 0.5, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      trem: (v) => ({ depth: 0.26, rate: v.speed ?? 0.6 }),
      chorus: (v) => ({ mix: v.wide ?? 0.35, rate: 0.8 }),
      reverb: (v) => v.hall ?? 0.5,
      bass: () => 3.5,
      air: () => 2.5,
    }),
    toFfmpeg: (v) => {
      const wd = v.wide ?? 0.35;
      const hl = v.hall ?? 0.5;
      return {
        filters: [
          'bass=g=3.5:f=100',
          'treble=g=2.5:f=11000',
          `tremolo=f=${(v.speed ?? 0.6).toFixed(2)}:d=0.26`,
          wd > 0.02 ? `chorus=0.55:${(0.35 + wd * 0.5).toFixed(2)}:35|52:0.4|0.3:0.25|0.35:0.8|1.2` : '',
          reverbFilterStr(hl, 1.15),
        ].filter(Boolean),
        hasTail: hl > 0.05,
      };
    },
  },
  {
    id: 'cave-deep',
    name: 'مغارة عميقة',
    category: 'قاعات',
    description: 'صدى صخري بعيد ومظلم',
    kind: 'filter',
    params: [
      { key: 'depth', label: 'عمق المغارة', min: 0.2, max: 1, step: 0.01, default: 0.84, unit: '%' },
      { key: 'repeat', label: 'تكرار بعيد', min: 0.1, max: 0.8, step: 0.01, default: 0.5, unit: '%' },
      { key: 'dark', label: 'ظلمة', min: 2500, max: 12000, step: 250, default: 5000, unit: 'Hz' },
    ],
    toWebAudio: createRichWebAudio({
      lp: (v) => v.dark ?? 5000,
      bass: () => 4,
      reverb: (v) => v.depth ?? 0.84,
      echo: (v) => ({ mix: 0.32, delay: 0.5, fb: v.repeat ?? 0.5 }),
    }),
    toFfmpeg: (v) => ({
      filters: [
        'bass=g=4:f=100',
        `lowpass=f=${Math.round(v.dark ?? 5000)}`,
        echoFilterStr(0.32, 0.5, v.repeat ?? 0.5),
        reverbFilterStr(v.depth ?? 0.84, 1.5),
      ].filter(Boolean),
      hasTail: true,
    }),
  },
  {
    id: 'bass-boost',
    name: 'جهير عميق',
    category: 'موسيقى',
    description: 'تضخيم نقي للترددات المنخفضة',
    kind: 'filter',
    params: [
      { key: 'power', label: 'قوة الجهير', min: 0, max: 12, step: 0.5, default: 8, unit: 'dB' },
      { key: 'body', label: 'امتلاء', min: 0, max: 8, step: 0.5, default: 4, unit: 'dB' },
      { key: 'tight', label: 'تماسك', min: 0, max: 1, step: 0.01, default: 0.5, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      bass: (v) => v.power ?? 8,
      mid: (v) => (v.body ?? 4) * 0.5,
      comp: (v) => v.tight ?? 0.5,
      gain: () => 0.92,
    }),
    toFfmpeg: (v) => ({
      filters: [
        `bass=g=${(v.power ?? 8).toFixed(1)}:f=75`,
        `equalizer=f=200:width_type=q:w=1:g=${((v.body ?? 4) * 0.5).toFixed(1)}`,
        (v.tight ?? 0.5) > 0.05
          ? `acompressor=threshold=-20dB:ratio=${(1 + (v.tight ?? 0.5) * 4).toFixed(1)}`
          : '',
        'volume=0.92',
      ].filter(Boolean),
    }),
  },

  // ---------- Studio Microphone Effects ----------
  {
    id: 'vocal-enhancer',
    name: 'تحسين الصوت',
    category: 'ميكروفون',
    description: 'تعزيز نقاء وجودة الحنجرة تلقائياً',
    badge: 'diamond',
    kind: 'filter',
    params: [
      { key: 'clarity', label: 'الوضوح', min: 0, max: 8, step: 0.5, default: 4, unit: 'dB' },
      { key: 'warmth', label: 'الدفء', min: 0, max: 6, step: 0.5, default: 2.5, unit: 'dB' },
      { key: 'comp', label: 'توازن الصوت', min: 0, max: 1, step: 0.01, default: 0.6, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 85,
      bass: (v) => v.warmth ?? 2.5,
      presence: (v) => v.clarity ?? 4,
      air: () => 2.5,
      comp: (v) => v.comp ?? 0.6,
    }),
    toFfmpeg: (v) => ({
      filters: [
        'highpass=f=85',
        `bass=g=${(v.warmth ?? 2.5).toFixed(1)}:f=105`,
        `equalizer=f=3600:width_type=q:w=1:g=${(v.clarity ?? 4).toFixed(1)}`,
        'treble=g=2.5:f=11500',
        `acompressor=threshold=-21dB:ratio=${(1 + (v.comp ?? 0.6) * 4).toFixed(1)}`,
      ],
    }),
  },
  {
    id: 'voice-clarity',
    name: 'نقاء الحروف',
    category: 'ميكروفون',
    description: 'إبراز الكلمات ومخارج الحروف بوضوح فائق',
    kind: 'filter',
    params: [
      { key: 'clarity', label: 'بروز الحروف', min: 0, max: 10, step: 0.5, default: 5.5, unit: 'dB' },
      { key: 'trimLow', label: 'تخفيف الغموض', min: -8, max: 0, step: 0.5, default: -3.5, unit: 'dB' },
      { key: 'air', label: 'لمعة عالية', min: 0, max: 8, step: 0.5, default: 3, unit: 'dB' },
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 105,
      mid: (v) => v.trimLow ?? -3.5,
      presence: (v) => v.clarity ?? 5.5,
      air: (v) => v.air ?? 3,
      comp: () => 0.55,
    }),
    toFfmpeg: (v) => ({
      filters: [
        'highpass=f=105',
        `equalizer=f=320:width_type=q:w=1.2:g=${(v.trimLow ?? -3.5).toFixed(1)}`,
        `equalizer=f=3800:width_type=q:w=1:g=${(v.clarity ?? 5.5).toFixed(1)}`,
        `treble=g=${(v.air ?? 3).toFixed(1)}:f=12000`,
        'acompressor=threshold=-22dB:ratio=3.5',
      ],
    }),
  },
  {
    id: 'deep-voice',
    name: 'صوت عميق وفخم',
    category: 'ميكروفون',
    description: 'عمق صدري رصين وفخامة في الإلقاء',
    kind: 'filter',
    params: [
      { key: 'pitch', label: 'العمق الصوتي', min: -8, max: 0, step: 0.5, default: -2.5, unit: 'نغمة' },
      { key: 'bass', label: 'امتلاء الجهير', min: 0, max: 12, step: 0.5, default: 6, unit: 'dB' },
      { key: 'comp', label: 'ثبات الأداء', min: 0, max: 1, step: 0.01, default: 0.55, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      playback: (v) => ({ speed: 1, pitchSemitones: v.pitch ?? -2.5 }),
      hp: () => 70,
      bass: (v) => v.bass ?? 6,
      presence: () => 2,
      comp: (v) => v.comp ?? 0.55,
    }),
    toFfmpeg: (v, ctx) => ({
      filters: [
        'highpass=f=70',
        `bass=g=${(v.bass ?? 6).toFixed(1)}:f=95`,
        'equalizer=f=3400:width_type=q:w=1:g=2',
        `acompressor=threshold=-21dB:ratio=${(1 + (v.comp ?? 0.55) * 4).toFixed(1)}`,
        ...buildPitchFilters(v.pitch ?? -2.5, ctx),
      ],
    }),
  },
  {
    id: 'treble-boost',
    name: 'تعزيز الحدة العالية',
    category: 'ميكروفون',
    description: 'تفتيح الترددات العالية وإضافة إشراق هوائي',
    kind: 'filter',
    params: [
      { key: 'treble', label: 'الترددات العالية', min: 0, max: 12, step: 0.5, default: 6.5, unit: 'dB' },
      { key: 'presence', label: 'الإشراق', min: 0, max: 8, step: 0.5, default: 3, unit: 'dB' },
      { key: 'level', label: 'مستوى الخرج', min: 0.6, max: 1.3, step: 0.02, default: 0.96, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      presence: (v) => v.presence ?? 3,
      air: (v) => v.treble ?? 6.5,
      gain: (v) => v.level ?? 0.96,
    }),
    toFfmpeg: (v) => ({
      filters: [
        `equalizer=f=4000:width_type=q:w=1:g=${(v.presence ?? 3).toFixed(1)}`,
        `treble=g=${(v.treble ?? 6.5).toFixed(1)}:f=10000`,
        `volume=${(v.level ?? 0.96).toFixed(2)}`,
      ],
    }),
  },
  {
    id: 'warm-voice',
    name: 'صوت دافئ ناعم',
    category: 'ميكروفون',
    description: 'نعومة مريحة للأذن بدون قسوة الترددات الحادة',
    kind: 'filter',
    params: [
      { key: 'warmth', label: 'الدفء', min: 0, max: 10, step: 0.5, default: 5, unit: 'dB' },
      { key: 'smooth', label: 'النعومة', min: 6000, max: 18000, step: 500, default: 11500, unit: 'Hz' },
      { key: 'drive', label: 'تشبع أنبوبي', min: 0, max: 0.35, step: 0.01, default: 0.1, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 80,
      lp: (v) => v.smooth ?? 11500,
      bass: (v) => v.warmth ?? 5,
      mid: () => 1.5,
      drive: (v) => v.drive ?? 0.1,
      comp: () => 0.45,
    }),
    toFfmpeg: (v) => ({
      filters: [
        'highpass=f=80',
        `bass=g=${(v.warmth ?? 5).toFixed(1)}:f=120`,
        'equalizer=f=420:width_type=q:w=1:g=1.5',
        `lowpass=f=${Math.round(v.smooth ?? 11500)}`,
        `asoftclip=type=tanh:threshold=${Math.max(0.3, 1 - (v.drive ?? 0.1) * 0.8).toFixed(2)}`,
      ],
    }),
  },
  {
    id: 'vocal-presence',
    name: 'حضور وقوة الصوت',
    category: 'ميكروفون',
    description: 'إبراز الصوت أمام الموسيقى أو الخلفية بقوة',
    badge: 'جديد',
    kind: 'filter',
    params: [
      { key: 'presence', label: 'قوة الحضور', min: 0, max: 10, step: 0.5, default: 6, unit: 'dB' },
      { key: 'punch', label: 'ضغط أمامي', min: 0, max: 1, step: 0.01, default: 0.72, unit: '%' },
      { key: 'air', label: 'بريق النهاية', min: 0, max: 6, step: 0.5, default: 2.5, unit: 'dB' },
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 95,
      presence: (v) => v.presence ?? 6,
      air: (v) => v.air ?? 2.5,
      comp: (v) => v.punch ?? 0.72,
      gain: () => 1.08,
    }),
    toFfmpeg: (v) => ({
      filters: [
        'highpass=f=95',
        `equalizer=f=3200:width_type=q:w=1:g=${(v.presence ?? 6).toFixed(1)}`,
        `treble=g=${(v.air ?? 2.5).toFixed(1)}:f=11500`,
        `acompressor=threshold=-19dB:ratio=${(1 + (v.punch ?? 0.72) * 5).toFixed(1)}`,
        'volume=1.08',
      ],
    }),
  },
  {
    id: 'noise-reduction-fx',
    name: 'عزل الضوضاء',
    category: 'ميكروفون',
    description: 'تنقية التسجيل من الهسيس والضجيج المحيط',
    kind: 'filter',
    params: [
      { key: 'amount', label: 'قوة العزل', min: 0, max: 1, step: 0.01, default: 0.65, unit: '%' },
      { key: 'clarity', label: 'تعويض النقاء', min: 0, max: 6, step: 0.5, default: 2, unit: 'dB' },
    ],
    toWebAudio: createRichWebAudio({
      hp: (v) => 60 + (v.amount ?? 0.65) * 75,
      lp: (v) => 19500 - (v.amount ?? 0.65) * 6000,
      presence: (v) => v.clarity ?? 2,
      comp: () => 0.35,
    }),
    toFfmpeg: (v) => ({
      filters: [
        `highpass=f=${Math.round(60 + (v.amount ?? 0.65) * 75)}`,
        `afftdn=nr=${(8 + (v.amount ?? 0.65) * 36).toFixed(1)}:nf=-38`,
        `equalizer=f=3500:width_type=q:w=1:g=${(v.clarity ?? 2).toFixed(1)}`,
      ],
    }),
  },

  // ---------- Full Echo & Reverb Suite (Independent Controls) ----------
  makeEchoReverbEffect({
    id: 'studio-reverb',
    name: 'ريفيرب الاستوديو',
    description: 'انعكاس استوديو احترافي ناعم ومتوازن',
    badge: 'diamond',
    echoPower: 0.22,
    echoDelay: 0.14,
    reverbTime: 0.45,
    roomSize: 0.85,
    repeatLevel: 0.2,
    mix: 0.68,
    reverbTone: 13500,
    presence: 2,
  }),
  makeEchoReverbEffect({
    id: 'cathedral-reverb',
    name: 'ريفيرب الكاتدرائية',
    description: 'امتداد صوتي عظيم وقبة رخامية مهيبة',
    echoPower: 0.4,
    echoDelay: 0.42,
    reverbTime: 0.9,
    roomSize: 1.65,
    repeatLevel: 0.46,
    mix: 0.82,
    reverbTone: 11000,
    bass: 2,
  }),
  makeEchoReverbEffect({
    id: 'mountain-echo',
    name: 'صدى الجبل',
    description: 'تردد صوتي واضح بين القمم والوديان',
    badge: 'diamond',
    echoPower: 0.72,
    echoDelay: 0.56,
    reverbTime: 0.55,
    roomSize: 1.45,
    repeatLevel: 0.58,
    mix: 0.75,
    reverbTone: 9000,
    bass: 2.5,
    presence: 2.5,
  }),
  makeEchoReverbEffect({
    id: 'deep-echo',
    name: 'صدى عميق',
    description: 'صدى ثقيل ومظلم يملأ الخلفية',
    echoPower: 0.65,
    echoDelay: 0.48,
    reverbTime: 0.68,
    roomSize: 1.35,
    repeatLevel: 0.56,
    mix: 0.72,
    reverbTone: 6500,
    bass: 4.5,
  }),
  makeEchoReverbEffect({
    id: 'ping-pong-echo',
    name: 'صدى بينغ بونغ',
    description: 'ارتداد ستيريو يتنقل يميناً ويساراً بإيقاع متناوب',
    badge: 'جديد',
    echoPower: 0.68,
    echoDelay: 0.34,
    reverbTime: 0.35,
    roomSize: 1.1,
    repeatLevel: 0.54,
    mix: 0.78,
    reverbTone: 12000,
    pingPongMode: true,
  }),
  makeEchoReverbEffect({
    id: 'plate-reverb',
    name: 'ريفيرب البليت',
    description: 'كلاسيكي معدني لامع مثالي للغناء والشيلات',
    echoPower: 0.18,
    echoDelay: 0.09,
    reverbTime: 0.62,
    roomSize: 0.95,
    repeatLevel: 0.25,
    mix: 0.7,
    reverbTone: 15500,
    presence: 3,
  }),
  makeEchoReverbEffect({
    id: 'room-reverb',
    name: 'ريفيرب الغرفة',
    description: 'مساحة غرفة طبيعية قريبة وغير مبالغ فيها',
    echoPower: 0.15,
    echoDelay: 0.08,
    reverbTime: 0.32,
    roomSize: 0.6,
    repeatLevel: 0.15,
    mix: 0.6,
    reverbTone: 12500,
  }),
  makeEchoReverbEffect({
    id: 'arena-reverb',
    name: 'ريفيرب الساحة',
    description: 'اتساع ملاعب وساحات الحفلات الكبيرة',
    echoPower: 0.52,
    echoDelay: 0.36,
    reverbTime: 0.78,
    roomSize: 1.5,
    repeatLevel: 0.42,
    mix: 0.76,
    reverbTone: 10500,
    bass: 3,
  }),
  makeEchoReverbEffect({
    id: 'long-echo',
    name: 'صدى طويل',
    description: 'تكرار ممتد بزمن تأخير طويل وواضح',
    echoPower: 0.7,
    echoDelay: 0.78,
    reverbTime: 0.45,
    roomSize: 1.3,
    repeatLevel: 0.64,
    mix: 0.72,
    reverbTone: 10000,
  }),
  makeEchoReverbEffect({
    id: 'short-echo',
    name: 'صدى قصير',
    description: 'تردد سريع ومكثف يمنح الصوت سماكة',
    echoPower: 0.48,
    echoDelay: 0.1,
    reverbTime: 0.24,
    roomSize: 0.65,
    repeatLevel: 0.22,
    mix: 0.64,
    reverbTone: 13000,
  }),
  makeEchoReverbEffect({
    id: 'cinematic-reverb',
    name: 'ريفيرب سينمائي',
    description: 'ضخامة درامية وامتداد ناعم للأعمال السينمائية',
    badge: 'جديد',
    echoPower: 0.42,
    echoDelay: 0.38,
    reverbTime: 0.85,
    roomSize: 1.55,
    repeatLevel: 0.44,
    mix: 0.8,
    reverbTone: 9500,
    bass: 4,
    presence: 2,
  }),

  // ---------- Yemeni Zamel & Shilat (الزوامل اليمنية والشيلات) ----------
  {
    id: 'zamel-studio',
    name: 'زامل استوديو',
    category: 'زوامل وشيلات',
    description: 'وزنية استوديو احترافية خاصة بالزوامل اليمنية الصافية',
    badge: 'diamond',
    kind: 'filter',
    params: [
      { key: 'clarity', label: 'نقاء المنشد', min: 0, max: 8, step: 0.5, default: 4.5, unit: 'dB' },
      { key: 'bass', label: 'فخامة الجهير', min: 0, max: 10, step: 0.5, default: 4.5, unit: 'dB' },
      { key: 'echo', label: 'صدى الاستوديو', min: 0, max: 1, step: 0.01, default: 0.38, unit: '%' },
      { key: 'wide', label: 'اتساع الستيريو', min: 1, max: 1.7, step: 0.05, default: 1.25, unit: 'x' },
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 85,
      bass: (v) => v.bass ?? 4.5,
      presence: (v) => v.clarity ?? 4.5,
      air: () => 3,
      comp: () => 0.72,
      stereoWidth: (v) => v.wide ?? 1.25,
      echo: (v) => ({ mix: (v.echo ?? 0.38) * 0.55, delay: 0.24, fb: 0.3 }),
      reverb: (v) => (v.echo ?? 0.38) * 0.88,
    }),
    toFfmpeg: (v) => {
      const ec = v.echo ?? 0.38;
      const wd = v.wide ?? 1.25;
      return {
        filters: [
          'highpass=f=85',
          `bass=g=${(v.bass ?? 4.5).toFixed(1)}:f=95`,
          `equalizer=f=3500:width_type=q:w=1:g=${(v.clarity ?? 4.5).toFixed(1)}`,
          'treble=g=3:f=11500',
          'acompressor=threshold=-19dB:ratio=4.5',
          wd > 1.02 ? `extrastereo=m=${wd.toFixed(2)}` : '',
          echoFilterStr(ec * 0.55, 0.24, 0.3),
          reverbFilterStr(ec * 0.88, 1.0),
        ].filter(Boolean),
        hasTail: ec > 0.02,
      };
    },
  },
  {
    id: 'yemen-zamel-echo',
    name: 'صدى زوامل اليمن',
    category: 'زوامل وشيلات',
    description: 'صدى يمني أصيل وممتد يناسب الأداء الجماعي والفردي',
    badge: 'diamond',
    kind: 'filter',
    params: [
      { key: 'echoPower', label: 'قوة الصدى', min: 0, max: 1, step: 0.01, default: 0.62, unit: '%' },
      { key: 'echoDelay', label: 'مدة الصدى', min: 0.15, max: 0.9, step: 0.01, default: 0.42, unit: 'ث' },
      { key: 'repeatLevel', label: 'تكرار الصدى', min: 0, max: 0.8, step: 0.01, default: 0.48, unit: '%' },
      { key: 'bass', label: 'ثقل الصوت', min: 0, max: 10, step: 0.5, default: 4, unit: 'dB' },
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 80,
      bass: (v) => v.bass ?? 4,
      presence: () => 3.5,
      comp: () => 0.65,
      echo: (v) => ({
        mix: v.echoPower ?? 0.62,
        delay: v.echoDelay ?? 0.42,
        fb: v.repeatLevel ?? 0.48,
      }),
      reverb: (v) => (v.echoPower ?? 0.62) * 0.72,
    }),
    toFfmpeg: (v) => {
      const ep = v.echoPower ?? 0.62;
      return {
        filters: [
          'highpass=f=80',
          `bass=g=${(v.bass ?? 4).toFixed(1)}:f=95`,
          'equalizer=f=3400:width_type=q:w=1:g=3.5',
          'acompressor=threshold=-20dB:ratio=4',
          echoFilterStr(ep, v.echoDelay ?? 0.42, v.repeatLevel ?? 0.48),
          reverbFilterStr(ep * 0.72, 1.25),
        ].filter(Boolean),
        hasTail: ep > 0.02,
      };
    },
  },
  {
    id: 'mountain-zamel',
    name: 'زامل الجبل',
    category: 'زوامل وشيلات',
    description: 'صدى جبلي مهيب وعميق يحاكي أودية اليمن',
    badge: 'جديد',
    kind: 'filter',
    params: [
      { key: 'echo', label: 'صدى الجبل', min: 0, max: 1, step: 0.01, default: 0.72, unit: '%' },
      { key: 'delay', label: 'اتساع الوادي', min: 0.2, max: 1.1, step: 0.02, default: 0.58, unit: 'ث' },
      { key: 'depth', label: 'هيبة الصوت', min: 0, max: 10, step: 0.5, default: 5, unit: 'dB' },
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 75,
      bass: (v) => v.depth ?? 5,
      presence: () => 3,
      comp: () => 0.6,
      echo: (v) => ({ mix: v.echo ?? 0.72, delay: v.delay ?? 0.58, fb: 0.56 }),
      reverb: (v) => (v.echo ?? 0.72) * 0.85,
      reverbTone: () => 9500,
    }),
    toFfmpeg: (v) => ({
      filters: [
        'highpass=f=75',
        `bass=g=${(v.depth ?? 5).toFixed(1)}:f=90`,
        'equalizer=f=3300:width_type=q:w=1:g=3',
        'acompressor=threshold=-20dB:ratio=4',
        echoFilterStr(v.echo ?? 0.72, v.delay ?? 0.58, 0.56),
        reverbFilterStr((v.echo ?? 0.72) * 0.85, 1.45),
      ].filter(Boolean),
      hasTail: true,
    }),
  },
  {
    id: 'epic-zamel',
    name: 'زامل حماسي',
    category: 'زوامل وشيلات',
    description: 'طاقة حماسية جبارة وكورال متسع للزوامل القوية',
    badge: 'جديد',
    kind: 'filter',
    params: [
      { key: 'bass', label: 'ضربة الجهير', min: 0, max: 12, step: 0.5, default: 6.5, unit: 'dB' },
      { key: 'chorus', label: 'تضخيم الحشود', min: 0, max: 1, step: 0.01, default: 0.36, unit: '%' },
      { key: 'echo', label: 'صدى ملحمي', min: 0, max: 1, step: 0.01, default: 0.55, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 75,
      bass: (v) => v.bass ?? 6.5,
      presence: () => 4.5,
      air: () => 3,
      comp: () => 0.78,
      chorus: (v) => ({ mix: v.chorus ?? 0.36, rate: 0.9 }),
      stereoWidth: () => 1.35,
      echo: (v) => ({ mix: (v.echo ?? 0.55) * 0.55, delay: 0.34, fb: 0.42 }),
      reverb: (v) => (v.echo ?? 0.55) * 0.9,
    }),
    toFfmpeg: (v) => {
      const ch = v.chorus ?? 0.36;
      const ec = v.echo ?? 0.55;
      return {
        filters: [
          'highpass=f=75',
          `bass=g=${(v.bass ?? 6.5).toFixed(1)}:f=90`,
          'equalizer=f=3600:width_type=q:w=1:g=4.5',
          'treble=g=3:f=12000',
          'acompressor=threshold=-18dB:ratio=5',
          ch > 0.02 ? `chorus=0.55:${(0.35 + ch * 0.5).toFixed(2)}:35|52:0.42|0.32:0.25|0.35:0.9|1.3` : '',
          'extrastereo=m=1.35',
          echoFilterStr(ec * 0.55, 0.34, 0.42),
          reverbFilterStr(ec * 0.9, 1.3),
        ].filter(Boolean),
        hasTail: true,
      };
    },
  },
  {
    id: 'powerful-vocals',
    name: 'تضخيم المنشد',
    category: 'زوامل وشيلات',
    description: 'دفع صوت المنشد للأمام بقوة وفخامة واضحة',
    kind: 'filter',
    params: [
      { key: 'power', label: 'قوة التضخيم', min: 0, max: 1, step: 0.01, default: 0.8, unit: '%' },
      { key: 'presence', label: 'بروز الحنجرة', min: 0, max: 8, step: 0.5, default: 5, unit: 'dB' },
      { key: 'warmth', label: 'ثقل الصدر', min: 0, max: 8, step: 0.5, default: 4, unit: 'dB' },
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 85,
      bass: (v) => v.warmth ?? 4,
      presence: (v) => v.presence ?? 5,
      comp: (v) => v.power ?? 0.8,
      drive: () => 0.08,
      reverb: () => 0.25,
      gain: () => 1.12,
    }),
    toFfmpeg: (v) => ({
      filters: [
        'highpass=f=85',
        `bass=g=${(v.warmth ?? 4).toFixed(1)}:f=105`,
        `equalizer=f=3400:width_type=q:w=1:g=${(v.presence ?? 5).toFixed(1)}`,
        `acompressor=threshold=-18dB:ratio=${(1 + (v.power ?? 0.8) * 5).toFixed(1)}`,
        'loudnorm=I=-14:TP=-1.2:LRA=9',
        reverbFilterStr(0.25, 0.9),
      ],
      hasTail: true,
    }),
  },
  {
    id: 'traditional-chant',
    name: 'نشيد تراثي',
    category: 'زوامل وشيلات',
    description: 'معالجة دافئة للأهازيج والإنشاد الشعبي التراثي',
    kind: 'filter',
    params: [
      { key: 'warmth', label: 'دفء التراث', min: 0, max: 8, step: 0.5, default: 4, unit: 'dB' },
      { key: 'hall', label: 'رحابة المجلس', min: 0, max: 1, step: 0.01, default: 0.52, unit: '%' },
      { key: 'clarity', label: 'وضوح', min: 0, max: 6, step: 0.5, default: 2.5, unit: 'dB' },
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 90,
      lp: () => 14500,
      bass: (v) => v.warmth ?? 4,
      mid: () => 2,
      presence: (v) => v.clarity ?? 2.5,
      comp: () => 0.5,
      reverb: (v) => v.hall ?? 0.52,
      echo: () => ({ mix: 0.24, delay: 0.28, fb: 0.28 }),
    }),
    toFfmpeg: (v) => ({
      filters: [
        'highpass=f=90',
        `bass=g=${(v.warmth ?? 4).toFixed(1)}:f=110`,
        'equalizer=f=800:width_type=q:w=1:g=2',
        `equalizer=f=3200:width_type=q:w=1:g=${(v.clarity ?? 2.5).toFixed(1)}`,
        'lowpass=f=14500',
        echoFilterStr(0.24, 0.28, 0.28),
        reverbFilterStr(v.hall ?? 0.52, 1.05),
      ],
      hasTail: true,
    }),
  },
  {
    id: 'group-chorus',
    name: 'كورال جماعي',
    category: 'زوامل وشيلات',
    description: 'تعدد أصوات يعطي إحساس الصفوف والجوقة الجماعية',
    badge: 'diamond',
    kind: 'filter',
    params: [
      { key: 'voices', label: 'كثافة الصفوف', min: 0, max: 1, step: 0.01, default: 0.68, unit: '%' },
      { key: 'speed', label: 'تمايل النبرة', min: 0.4, max: 2.5, step: 0.1, default: 1.0, unit: 'Hz' },
      { key: 'hall', label: 'صدى القاعة', min: 0, max: 1, step: 0.01, default: 0.45, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      chorus: (v) => ({ mix: v.voices ?? 0.68, rate: v.speed ?? 1.0 }),
      reverb: (v) => v.hall ?? 0.45,
      bass: () => 2.5,
      presence: () => 2,
    }),
    toFfmpeg: (v) => {
      const vc = v.voices ?? 0.68;
      const sp = v.speed ?? 1.0;
      const hl = v.hall ?? 0.45;
      return {
        filters: [
          'bass=g=2.5:f=100',
          'equalizer=f=3400:width_type=q:w=1:g=2',
          `chorus=0.52:${(0.35 + vc * 0.55).toFixed(2)}:32|48|64:0.42|0.35|0.28:0.25|0.35|0.42:${sp.toFixed(2)}|${(sp * 1.25).toFixed(2)}|${(sp * 1.55).toFixed(2)}`,
          reverbFilterStr(hl, 1.15),
        ].filter(Boolean),
        hasTail: true,
      };
    },
  },
  {
    id: 'wide-chorus',
    name: 'كورال واسع',
    category: 'زوامل وشيلات',
    description: 'توزيع ستيريو عريض جداً يحيط بالمستمع من الجهتين',
    kind: 'filter',
    params: [
      { key: 'width', label: 'اتساع الستيريو', min: 1, max: 2, step: 0.05, default: 1.7, unit: 'x' },
      { key: 'voices', label: 'طبقات الكورال', min: 0, max: 1, step: 0.01, default: 0.62, unit: '%' },
      { key: 'hall', label: 'عمق المكان', min: 0, max: 1, step: 0.01, default: 0.52, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      chorus: (v) => ({ mix: v.voices ?? 0.62, rate: 0.95 }),
      stereoWidth: (v) => v.width ?? 1.7,
      reverb: (v) => v.hall ?? 0.52,
      echo: () => ({ mix: 0.25, delay: 0.3, fb: 0.32 }),
    }),
    toFfmpeg: (v) => ({
      filters: [
        `chorus=0.52:${(0.35 + (v.voices ?? 0.62) * 0.5).toFixed(2)}:35|52:0.4|0.3:0.25|0.35:0.95|1.35`,
        `extrastereo=m=${(v.width ?? 1.7).toFixed(2)}`,
        echoFilterStr(0.25, 0.3, 0.32),
        reverbFilterStr(v.hall ?? 0.52, 1.25),
      ],
      hasTail: true,
    }),
  },
  {
    id: 'cinematic-vocal',
    name: 'منشد سينمائي',
    category: 'زوامل وشيلات',
    description: 'طابع ملحمي فخم للمقاطع الحماسية والافتتاحيات',
    kind: 'filter',
    params: [
      { key: 'depth', label: 'عمق ملحمي', min: 0, max: 12, step: 0.5, default: 6, unit: 'dB' },
      { key: 'hall', label: 'اتساع سينمائي', min: 0, max: 1, step: 0.01, default: 0.72, unit: '%' },
      { key: 'shine', label: 'إشراق', min: 0, max: 8, step: 0.5, default: 3.5, unit: 'dB' },
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 75,
      bass: (v) => v.depth ?? 6,
      presence: (v) => v.shine ?? 3.5,
      air: () => 2.5,
      comp: () => 0.72,
      stereoWidth: () => 1.45,
      reverb: (v) => v.hall ?? 0.72,
      echo: () => ({ mix: 0.3, delay: 0.4, fb: 0.38 }),
    }),
    toFfmpeg: (v) => ({
      filters: [
        'highpass=f=75',
        `bass=g=${(v.depth ?? 6).toFixed(1)}:f=90`,
        `equalizer=f=3500:width_type=q:w=1:g=${(v.shine ?? 3.5).toFixed(1)}`,
        'treble=g=2.5:f=11500',
        'acompressor=threshold=-19dB:ratio=4.5',
        'extrastereo=m=1.45',
        echoFilterStr(0.3, 0.4, 0.38),
        reverbFilterStr(v.hall ?? 0.72, 1.4),
      ],
      hasTail: true,
    }),
  },
  {
    id: 'concert-vocal',
    name: 'منشد الحفل',
    category: 'زوامل وشيلات',
    description: 'صوت مباشر لامع كما في المهرجانات والحفلات',
    kind: 'filter',
    params: [
      { key: 'stage', label: 'صدى المسرح', min: 0, max: 1, step: 0.01, default: 0.58, unit: '%' },
      { key: 'shine', label: 'وضوح الحفل', min: 0, max: 8, step: 0.5, default: 4, unit: 'dB' },
      { key: 'punch', label: 'قوة الميكروفون', min: 0, max: 1, step: 0.01, default: 0.7, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 85,
      bass: () => 3.5,
      presence: (v) => v.shine ?? 4,
      air: () => 3.5,
      comp: (v) => v.punch ?? 0.7,
      reverb: (v) => v.stage ?? 0.58,
      echo: (v) => ({ mix: (v.stage ?? 0.58) * 0.45, delay: 0.22, fb: 0.3 }),
    }),
    toFfmpeg: (v) => ({
      filters: [
        'highpass=f=85',
        'bass=g=3.5:f=100',
        `equalizer=f=3600:width_type=q:w=1:g=${(v.shine ?? 4).toFixed(1)}`,
        'treble=g=3.5:f=12000',
        `acompressor=threshold=-19dB:ratio=${(1 + (v.punch ?? 0.7) * 4.5).toFixed(1)}`,
        echoFilterStr((v.stage ?? 0.58) * 0.45, 0.22, 0.3),
        reverbFilterStr(v.stage ?? 0.58, 1.15),
      ],
      hasTail: true,
    }),
  },

  // ---------- Music & Songs Pro Suite (الموسيقى والأغاني) ----------
  {
    id: 'stereo-enhancer',
    name: 'توسيع الستيريو',
    category: 'موسيقى',
    description: 'فتح المجال الصوتي يميناً ويساراً برحابة مريحة',
    badge: 'diamond',
    kind: 'filter',
    params: [
      { key: 'width', label: 'اتساع المجال', min: 1, max: 2.1, step: 0.05, default: 1.65, unit: 'x' },
      { key: 'air', label: 'هواء الستيريو', min: 0, max: 6, step: 0.5, default: 2.5, unit: 'dB' },
    ],
    toWebAudio: createRichWebAudio({
      stereoWidth: (v) => v.width ?? 1.65,
      air: (v) => v.air ?? 2.5,
    }),
    toFfmpeg: (v) => ({
      filters: [
        `extrastereo=m=${(v.width ?? 1.65).toFixed(2)}`,
        `treble=g=${(v.air ?? 2.5).toFixed(1)}:f=11500`,
      ],
    }),
  },
  {
    id: 'surround-effect',
    name: 'صوت محيطي',
    category: 'موسيقى',
    description: 'توزيع محيطي غامر للأفلام والمقاطع الموسيقية',
    badge: 'جديد',
    kind: 'filter',
    params: [
      { key: 'width', label: 'المحيطية', min: 1, max: 2.1, step: 0.05, default: 1.75, unit: 'x' },
      { key: 'depth', label: 'العمق المكاني', min: 0, max: 1, step: 0.01, default: 0.48, unit: '%' },
      { key: 'bass', label: 'عمق الجهير', min: 0, max: 8, step: 0.5, default: 3.5, unit: 'dB' },
    ],
    toWebAudio: createRichWebAudio({
      stereoWidth: (v) => v.width ?? 1.75,
      chorus: () => ({ mix: 0.22, rate: 0.7 }),
      reverb: (v) => v.depth ?? 0.48,
      bass: (v) => v.bass ?? 3.5,
    }),
    toFfmpeg: (v) => ({
      filters: [
        `bass=g=${(v.bass ?? 3.5).toFixed(1)}:f=90`,
        'chorus=0.55:0.44:35|52:0.4|0.3:0.25|0.35:0.7|1.0',
        `extrastereo=m=${(v.width ?? 1.75).toFixed(2)}`,
        reverbFilterStr(v.depth ?? 0.48, 1.25),
      ],
      hasTail: (v.depth ?? 0.48) > 0.05,
    }),
  },
  {
    id: 'music-bass',
    name: 'جهير الموسيقى',
    category: 'موسيقى',
    description: 'دعم إيقاع الطبل والجهير العميق للموسيقى والأغاني',
    kind: 'filter',
    params: [
      { key: 'sub', label: 'عمق الإيقاع', min: 0, max: 12, step: 0.5, default: 7.5, unit: 'dB' },
      { key: 'punch', label: 'قوة الضربة', min: 0, max: 1, step: 0.01, default: 0.55, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      bass: (v) => v.sub ?? 7.5,
      presence: () => 1.5,
      comp: (v) => v.punch ?? 0.55,
      gain: () => 0.94,
    }),
    toFfmpeg: (v) => ({
      filters: [
        `bass=g=${(v.sub ?? 7.5).toFixed(1)}:f=75`,
        'equalizer=f=3600:width_type=q:w=1:g=1.5',
        `acompressor=threshold=-20dB:ratio=${(1 + (v.punch ?? 0.55) * 4).toFixed(1)}`,
        'volume=0.94',
      ],
    }),
  },
  {
    id: 'music-clarity',
    name: 'وضوح الموسيقى',
    category: 'موسيقى',
    description: 'تنظيف التداخل الترددي وإبراز التفاصيل الدقيقة',
    kind: 'filter',
    params: [
      { key: 'detail', label: 'التفاصيل', min: 0, max: 8, step: 0.5, default: 4, unit: 'dB' },
      { key: 'air', label: 'الهواء واللمعة', min: 0, max: 8, step: 0.5, default: 4, unit: 'dB' },
      { key: 'clean', label: 'تنقية الوسط', min: -6, max: 0, step: 0.5, default: -2.5, unit: 'dB' },
    ],
    toWebAudio: createRichWebAudio({
      mid: (v) => v.clean ?? -2.5,
      presence: (v) => v.detail ?? 4,
      air: (v) => v.air ?? 4,
      stereoWidth: () => 1.25,
    }),
    toFfmpeg: (v) => ({
      filters: [
        `equalizer=f=380:width_type=q:w=1.2:g=${(v.clean ?? -2.5).toFixed(1)}`,
        `equalizer=f=3800:width_type=q:w=1:g=${(v.detail ?? 4).toFixed(1)}`,
        `treble=g=${(v.air ?? 4).toFixed(1)}:f=12000`,
        'extrastereo=m=1.25',
      ],
    }),
  },
  {
    id: 'deep-music',
    name: 'موسيقى عميقة',
    category: 'موسيقى',
    description: 'إحساس ليلي خافت ودافئ بجهير غني',
    kind: 'filter',
    params: [
      { key: 'bass', label: 'العمق', min: 0, max: 12, step: 0.5, default: 6, unit: 'dB' },
      { key: 'tone', label: 'نغمة داكنة', min: 3000, max: 16000, step: 500, default: 7500, unit: 'Hz' },
      { key: 'space', label: 'مساحة', min: 0, max: 1, step: 0.01, default: 0.45, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      bass: (v) => v.bass ?? 6,
      lp: (v) => v.tone ?? 7500,
      reverb: (v) => v.space ?? 0.45,
      reverbTone: () => 7000,
    }),
    toFfmpeg: (v) => ({
      filters: [
        `bass=g=${(v.bass ?? 6).toFixed(1)}:f=85`,
        `lowpass=f=${Math.round(v.tone ?? 7500)}`,
        reverbFilterStr(v.space ?? 0.45, 1.2),
      ],
      hasTail: true,
    }),
  },
  {
    id: 'cinematic-music',
    name: 'موسيقى سينمائية',
    category: 'موسيقى',
    description: 'ضخامة أوركسترالية واتساع شاشات السينما',
    kind: 'filter',
    params: [
      { key: 'scale', label: 'الضخامة', min: 0, max: 1, step: 0.01, default: 0.65, unit: '%' },
      { key: 'bass', label: 'قوة الأوركسترا', min: 0, max: 10, step: 0.5, default: 5.5, unit: 'dB' },
      { key: 'wide', label: 'اتساع', min: 1, max: 2, step: 0.05, default: 1.5, unit: 'x' },
    ],
    toWebAudio: createRichWebAudio({
      bass: (v) => v.bass ?? 5.5,
      air: () => 3,
      stereoWidth: (v) => v.wide ?? 1.5,
      reverb: (v) => v.scale ?? 0.65,
      comp: () => 0.5,
    }),
    toFfmpeg: (v) => ({
      filters: [
        `bass=g=${(v.bass ?? 5.5).toFixed(1)}:f=90`,
        'treble=g=3:f=11500',
        `extrastereo=m=${(v.wide ?? 1.5).toFixed(2)}`,
        'acompressor=threshold=-20dB:ratio=3.5',
        reverbFilterStr(v.scale ?? 0.65, 1.35),
      ],
      hasTail: true,
    }),
  },
  {
    id: 'vintage-music',
    name: 'موسيقى كلاسيكية',
    category: 'موسيقى',
    description: 'طابع الأشرطة القديمة الدافئة والحنين الكلاسيكي',
    kind: 'filter',
    params: [
      { key: 'warmth', label: 'دفء الشريط', min: 3000, max: 12000, step: 250, default: 5800, unit: 'Hz' },
      { key: 'drive', label: 'تشبع قديم', min: 0, max: 0.5, step: 0.01, default: 0.18, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 110,
      lp: (v) => v.warmth ?? 5800,
      mid: () => 2.5,
      drive: (v) => v.drive ?? 0.18,
      reverb: () => 0.2,
    }),
    toFfmpeg: (v) => ({
      filters: [
        'highpass=f=110',
        `lowpass=f=${Math.round(v.warmth ?? 5800)}`,
        'equalizer=f=900:width_type=q:w=1:g=2.5',
        `asoftclip=type=tanh:threshold=${Math.max(0.25, 1 - (v.drive ?? 0.18) * 0.8).toFixed(2)}`,
        reverbFilterStr(0.2, 0.8),
      ],
      hasTail: true,
    }),
  },
  {
    id: 'instrumental-enhance',
    name: 'تحسين الآلات',
    category: 'موسيقى',
    description: 'إبراز العود والإيقاع والآلات الموسيقية بنقاء',
    kind: 'filter',
    params: [
      { key: 'shine', label: 'بريق الأوتار', min: 0, max: 8, step: 0.5, default: 4, unit: 'dB' },
      { key: 'body', label: 'امتلاء العود', min: 0, max: 8, step: 0.5, default: 3.5, unit: 'dB' },
      { key: 'wide', label: 'اتساع', min: 1, max: 1.9, step: 0.05, default: 1.4, unit: 'x' },
    ],
    toWebAudio: createRichWebAudio({
      bass: (v) => v.body ?? 3.5,
      presence: (v) => v.shine ?? 4,
      air: (v) => (v.shine ?? 4) * 0.75,
      stereoWidth: (v) => v.wide ?? 1.4,
      comp: () => 0.45,
    }),
    toFfmpeg: (v) => ({
      filters: [
        `bass=g=${(v.body ?? 3.5).toFixed(1)}:f=120`,
        `equalizer=f=3600:width_type=q:w=1:g=${(v.shine ?? 4).toFixed(1)}`,
        `treble=g=${((v.shine ?? 4) * 0.75).toFixed(1)}:f=11500`,
        `extrastereo=m=${(v.wide ?? 1.4).toFixed(2)}`,
        'acompressor=threshold=-22dB:ratio=3',
      ],
    }),
  },
  {
    id: 'slow-motion-audio',
    name: 'تبطيء الموسيقى',
    category: 'تأثيرات',
    description: 'أسلوب Slowed + Reverb الهادئ والعميق',
    badge: 'جديد',
    kind: 'filter',
    params: [
      { key: 'speed', label: 'نسبة البطء', min: 0.65, max: 1, step: 0.01, default: 0.84, unit: 'x' },
      { key: 'reverb', label: 'جرعة الريفيرب', min: 0, max: 1, step: 0.01, default: 0.55, unit: '%' },
      { key: 'bass', label: 'عمق', min: 0, max: 10, step: 0.5, default: 4, unit: 'dB' },
    ],
    toWebAudio: createRichWebAudio({
      playback: (v) => ({ speed: v.speed ?? 0.84, pitchSemitones: 0 }),
      bass: (v) => v.bass ?? 4,
      reverb: (v) => v.reverb ?? 0.55,
      reverbTone: () => 9000,
    }),
    toFfmpeg: (v, ctx) => {
      const spd = v.speed ?? 0.84;
      return {
        filters: [
          `bass=g=${(v.bass ?? 4).toFixed(1)}:f=95`,
          Math.abs(spd - 1) > 0.005 ? `asetrate=${Math.round(ctx.sampleRate * spd)},aresample=${ctx.sampleRate}` : '',
          reverbFilterStr(v.reverb ?? 0.55, 1.3),
        ].filter(Boolean),
        hasTail: (v.reverb ?? 0.55) > 0.05,
      };
    },
  },
  {
    id: 'pitch-shift-fx',
    name: 'تغيير النغمة',
    category: 'تأثيرات',
    description: 'رفع أو خفض طبقة الصوت والموسيقى بدون تغيير السرعة',
    kind: 'filter',
    params: [
      { key: 'pitch', label: 'درجة النغمة', min: -12, max: 12, step: 0.5, default: 2, unit: 'نغمة' },
      { key: 'clarity', label: 'وضوح', min: 0, max: 6, step: 0.5, default: 1.5, unit: 'dB' },
    ],
    toWebAudio: createRichWebAudio({
      playback: (v) => ({ speed: 1, pitchSemitones: v.pitch ?? 2 }),
      presence: (v) => v.clarity ?? 1.5,
    }),
    toFfmpeg: (v, ctx) => ({
      filters: [
        `equalizer=f=3400:width_type=q:w=1:g=${(v.clarity ?? 1.5).toFixed(1)}`,
        ...buildPitchFilters(v.pitch ?? 2, ctx),
      ],
    }),
  },
  {
    id: 'vocal-separation',
    name: 'عزل الغناء',
    category: 'تأثيرات',
    description: 'تقليل صوت المغني بالمنتصف لإبراز الموسيقى الخلفية',
    badge: 'جديد',
    kind: 'filter',
    params: [
      { key: 'cut', label: 'قوة العزل', min: 0, max: 1, step: 0.01, default: 0.9, unit: '%' },
      { key: 'bass', label: 'الحفاظ على الجهير', min: 0, max: 8, step: 0.5, default: 3, unit: 'dB' },
    ],
    toWebAudio: createRichWebAudio({
      vocalCut: (v) => v.cut ?? 0.9,
      bass: (v) => v.bass ?? 3,
    }),
    toFfmpeg: (v) => {
      const cut = v.cut ?? 0.9;
      return {
        filters: [
          cut > 0.05 ? `stereotools=mlev=${Math.max(0.05, 1 - cut * 0.92).toFixed(2)}:slev=1.15` : '',
          `bass=g=${(v.bass ?? 3).toFixed(1)}:f=110`,
        ].filter(Boolean),
      };
    },
  },
];

// ---------- 7 Audio Tools (Stackable in «الأدوات» Tab) ----------

export const TOOLS: EffectDefinition[] = [
  {
    id: 'tool-eq',
    name: 'الموازن',
    category: 'موسيقى',
    description: 'تحكم بـ 5 نطاقات ترددية مع منحنى حي',
    badge: 'diamond',
    kind: 'tool',
    params: [
      { key: 'b60', label: '60 هرتز (جهير)', min: -12, max: 12, step: 0.5, default: 0, unit: 'dB' },
      { key: 'b230', label: '230 هرتز (دافئ)', min: -12, max: 12, step: 0.5, default: 0, unit: 'dB' },
      { key: 'b910', label: '910 هرتز (وسط)', min: -12, max: 12, step: 0.5, default: 0, unit: 'dB' },
      { key: 'b3600', label: '3.6k هرتز (وضوح)', min: -12, max: 12, step: 0.5, default: 0, unit: 'dB' },
      { key: 'b14000', label: '14k هرتز (هواء)', min: -12, max: 12, step: 0.5, default: 0, unit: 'dB' },
    ],
    toWebAudio: (initial, ctx) => {
      const b0 = makeBiquad(ctx, 'lowshelf', 60);
      const b1 = makeBiquad(ctx, 'peaking', 230, 0, 1);
      const b2 = makeBiquad(ctx, 'peaking', 910, 0, 1);
      const b3 = makeBiquad(ctx, 'peaking', 3600, 0, 1);
      const b4 = makeBiquad(ctx, 'highshelf', 14000);
      b0.connect(b1);
      b1.connect(b2);
      b2.connect(b3);
      b3.connect(b4);
      const update = (v: Record<string, number>, c: BaseAudioContext) => {
        smoothSet(b0.gain, v.b60 ?? 0, c);
        smoothSet(b1.gain, v.b230 ?? 0, c);
        smoothSet(b2.gain, v.b910 ?? 0, c);
        smoothSet(b3.gain, v.b3600 ?? 0, c);
        smoothSet(b4.gain, v.b14000 ?? 0, c);
      };
      update(initial, ctx);
      return {
        input: b0,
        output: b4,
        update,
        dispose: () => b4.disconnect(),
      };
    },
    toFfmpeg: (v) => {
      const filters: string[] = [];
      const b0 = v.b60 ?? 0;
      const b1 = v.b230 ?? 0;
      const b2 = v.b910 ?? 0;
      const b3 = v.b3600 ?? 0;
      const b4 = v.b14000 ?? 0;
      if (Math.abs(b0) > 0.05) filters.push(`bass=g=${b0.toFixed(1)}:f=60:width_type=q:w=1`);
      if (Math.abs(b1) > 0.05) filters.push(`equalizer=f=230:width_type=q:w=1:g=${b1.toFixed(1)}`);
      if (Math.abs(b2) > 0.05) filters.push(`equalizer=f=910:width_type=q:w=1:g=${b2.toFixed(1)}`);
      if (Math.abs(b3) > 0.05) filters.push(`equalizer=f=3600:width_type=q:w=1:g=${b3.toFixed(1)}`);
      if (Math.abs(b4) > 0.05) filters.push(`treble=g=${b4.toFixed(1)}:f=14000:width_type=q:w=1`);
      return { filters };
    },
  },
  {
    id: 'tool-volume',
    name: 'مستوى الصوت',
    category: 'ميكروفون',
    description: 'رفع أو خفض قوة الصوت النهائية',
    kind: 'tool',
    params: [
      { key: 'volume', label: 'مستوى الصوت', min: 0, max: 2, step: 0.01, default: 1.0, unit: '%' },
    ],
    toWebAudio: (initial, ctx) => {
      const gain = ctx.createGain();
      const update = (v: Record<string, number>, c: BaseAudioContext) => {
        smoothSet(gain.gain, v.volume ?? 1.0, c);
      };
      update(initial, ctx);
      return { input: gain, output: gain, update, dispose: () => gain.disconnect() };
    },
    toFfmpeg: (v) => {
      const vol = v.volume ?? 1.0;
      return {
        filters: Math.abs(vol - 1) > 0.01 ? [`volume=${vol.toFixed(3)}`] : [],
      };
    },
  },
  {
    id: 'tool-speed-pitch',
    name: 'السرعة والنغمة',
    category: 'تأثيرات',
    description: 'تعديل السرعة والنغمة بدقة',
    kind: 'tool',
    params: [
      { key: 'speed', label: 'السرعة', min: 0.5, max: 2, step: 0.01, default: 1.0, unit: 'x' },
      { key: 'pitch', label: 'حدة النغمة', min: -12, max: 12, step: 0.5, default: 0, unit: 'نغمة' },
    ],
    toWebAudio: (initial, ctx) => {
      const g = ctx.createGain();
      return {
        input: g,
        output: g,
        update: () => undefined,
        getPlaybackFactor: (v) => ({
          speed: v.speed ?? initial.speed ?? 1,
          pitchSemitones: v.pitch ?? initial.pitch ?? 0,
        }),
        dispose: () => g.disconnect(),
      };
    },
    toFfmpeg: (v, ctx) => {
      const spd = v.speed ?? 1;
      const pitch = v.pitch ?? 0;
      const filters: string[] = [];
      if (Math.abs(spd - 1) > 0.005) {
        filters.push(`asetrate=${Math.round(ctx.sampleRate * spd)}`);
        filters.push(`aresample=${ctx.sampleRate}`);
      }
      filters.push(...buildPitchFilters(pitch, ctx));
      return { filters };
    },
  },
  {
    id: 'tool-denoise',
    name: 'إزالة الضوضاء',
    category: 'ميكروفون',
    description: 'تنظيف التسجيل من الضجيج المحيط',
    kind: 'tool',
    params: [
      { key: 'amount', label: 'قوة العزل', min: 0, max: 1, step: 0.01, default: 0.45, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      hp: (v) => 30 + (v.amount ?? 0.45) * 70,
      lp: (v) => 20000 - (v.amount ?? 0.45) * 6500,
    }),
    toFfmpeg: (v) => {
      const amt = v.amount ?? 0.45;
      return {
        filters: amt > 0.01 ? [`afftdn=nr=${(6 + amt * 38).toFixed(1)}:nf=-40`] : [],
      };
    },
  },
  {
    id: 'tool-clean',
    name: 'تحسين الصوت',
    category: 'ميكروفون',
    description: 'تصفية الهمهمة وضغط متوازن',
    kind: 'tool',
    params: [
      { key: 'strength', label: 'درجة التحسين', min: 0, max: 1, step: 0.01, default: 0.6, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      hp: (v) => 40 + (v.strength ?? 0.6) * 55,
      comp: (v) => v.strength ?? 0.6,
    }),
    toFfmpeg: (v) => {
      const st = v.strength ?? 0.6;
      if (st < 0.02) return { filters: [] };
      return {
        filters: [
          'highpass=f=90',
          `acompressor=threshold=-22dB:ratio=${(1 + st * 4).toFixed(1)}:attack=10:release=120`,
        ],
      };
    },
  },
  {
    id: 'tool-normalize',
    name: 'التطبيع',
    category: 'ميكروفون',
    description: 'توحيد شدة الصوت وفق معيار البث',
    kind: 'tool',
    params: [
      { key: 'target', label: 'قوة الموازنة', min: 0, max: 1, step: 0.01, default: 0.75, unit: '%' },
    ],
    toWebAudio: (initial, ctx) => {
      const comp = ctx.createDynamicsCompressor();
      const makeup = ctx.createGain();
      comp.connect(makeup);
      const update = (v: Record<string, number>, c: BaseAudioContext) => {
        const tgt = v.target ?? 0.75;
        smoothSet(comp.threshold, tgt > 0 ? -12 - tgt * 14 : 0, c);
        smoothSet(comp.ratio, 1 + tgt * 3, c);
        smoothSet(makeup.gain, 1 + tgt * 0.25, c);
      };
      update(initial, ctx);
      return { input: comp, output: makeup, update, dispose: () => makeup.disconnect() };
    },
    toFfmpeg: (v) => ({
      filters: (v.target ?? 0.75) > 0.05 ? ['loudnorm=I=-16:TP=-1.5:LRA=11'] : [],
    }),
  },
  {
    id: 'tool-pan',
    name: 'التوازن يمين/يسار',
    category: 'تأثيرات',
    description: 'توزيع الصوت بين السماعة اليسرى واليمنى',
    kind: 'tool',
    params: [
      { key: 'pan', label: 'التوازن يمين / يسار', min: -1, max: 1, step: 0.01, default: 0, unit: 'pan' },
    ],
    toWebAudio: (initial, ctx) => {
      const panner = ctx.createStereoPanner();
      const update = (v: Record<string, number>, c: BaseAudioContext) => {
        smoothSet(panner.pan, v.pan ?? 0, c);
      };
      update(initial, ctx);
      return { input: panner, output: panner, update, dispose: () => panner.disconnect() };
    },
    toFfmpeg: (v) => {
      const pan = v.pan ?? 0;
      return {
        filters: Math.abs(pan) > 0.01 ? [`stereotools=balance_out=${pan.toFixed(3)}`] : [],
      };
    },
  },
];

export const ALL_EFFECT_ITEMS: EffectDefinition[] = [...EFFECTS, ...TOOLS];

export function findEffectById(id: string): EffectDefinition | undefined {
  return ALL_EFFECT_ITEMS.find((item) => item.id === id);
}

export function getDefaultParamsFor(def: EffectDefinition): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of def.params) {
    out[p.key] = p.default;
  }
  return out;
}

export function formatEffectParamValue(param: EffectParamDef, value: number): string {
  if (param.unit === '%') return `${Math.round(value * 100)}%`;
  if (param.unit === 'x') return `${value.toFixed(2)}x`;
  if (param.unit === 'ث') return `${value.toFixed(2)} ث`;
  if (param.unit === 'ms') return `${value.toFixed(1)} ms`;
  if (param.unit === 'Hz') return `${Math.round(value)} Hz`;
  if (param.unit === 'dB') return `${value > 0 ? '+' : ''}${value.toFixed(1)} dB`;
  if (param.unit === 'نغمة') return `${value > 0 ? '+' : ''}${value.toFixed(1)}`;
  if (param.unit === 'pan') {
    if (Math.abs(value) < 0.02) return 'وسط';
    return `${value < 0 ? 'يسار ' : 'يمين '}${Math.round(Math.abs(value) * 100)}%`;
  }
  return value.toFixed(2);
}

// ---------- Shared Zod Schema for Server Job Export ----------

export const StudioJobPayloadSchema = z
  .object({
    format: z.enum(['mp3', 'wav', 'm4a', 'mp4']),
    mp3Bitrate: z.union([z.literal(192), z.literal(320)]).default(192),
    trim: z
      .object({
        start: z.number().finite().min(0),
        end: z.number().finite().positive(),
      })
      .refine((t) => t.end > t.start + 0.05, {
        message: 'يجب أن يكون وقت النهاية أكبر من البداية.',
      }),
    fadeIn: z.number().finite().min(0).max(10),
    fadeOut: z.number().finite().min(0).max(10),
    activeFilterId: z.string().min(1),
    filterParams: z.record(z.string(), z.number().finite()),
    secondaryFilterId: z.string().nullable().optional(),
    secondaryFilterParams: z.record(z.string(), z.number().finite()).optional(),
    activeTools: z.array(
      z.object({
        id: z.string().min(1),
        params: z.record(z.string(), z.number().finite()),
      })
    ),
  })
  .superRefine((data, ctx) => {
    const filterDef = EFFECTS.find((e) => e.id === data.activeFilterId);
    if (!filterDef) {
      ctx.addIssue({
        code: 'custom',
        path: ['activeFilterId'],
        message: 'المؤثر المحدد غير معروف.',
      });
      return;
    }

    for (const p of filterDef.params) {
      const val = data.filterParams[p.key];
      if (val !== undefined && (val < p.min - 1e-6 || val > p.max + 1e-6)) {
        ctx.addIssue({
          code: 'custom',
          path: ['filterParams', p.key],
          message: `قيمة "${p.label}" خارج النطاق المسموح.`,
        });
      }
    }

    if (data.secondaryFilterId) {
      const secDef = EFFECTS.find((e) => e.id === data.secondaryFilterId);
      if (!secDef) {
        ctx.addIssue({
          code: 'custom',
          path: ['secondaryFilterId'],
          message: 'المؤثر الإضافي المدمج غير معروف.',
        });
      } else if (data.secondaryFilterParams) {
        for (const p of secDef.params) {
          const val = data.secondaryFilterParams[p.key];
          if (val !== undefined && (val < p.min - 1e-6 || val > p.max + 1e-6)) {
            ctx.addIssue({
              code: 'custom',
              path: ['secondaryFilterParams', p.key],
              message: `قيمة "${p.label}" خارج النطاق المسموح.`,
            });
          }
        }
      }
    }

    for (let i = 0; i < data.activeTools.length; i++) {
      const toolEntry = data.activeTools[i];
      const toolDef = TOOLS.find((t) => t.id === toolEntry.id);
      if (!toolDef) {
        ctx.addIssue({
          code: 'custom',
          path: ['activeTools', i, 'id'],
          message: 'إحدى الأدوات غير معروفة.',
        });
        continue;
      }
      for (const p of toolDef.params) {
        const val = toolEntry.params[p.key];
        if (val !== undefined && (val < p.min - 1e-6 || val > p.max + 1e-6)) {
          ctx.addIssue({
            code: 'custom',
            path: ['activeTools', i, 'params', p.key],
            message: `قيمة "${p.label}" خارج النطاق المسموح.`,
          });
        }
      }
    }
  });

export type StudioJobPayload = z.infer<typeof StudioJobPayloadSchema>;
export type ExportFormat = StudioJobPayload['format'];
export type Mp3Bitrate = StudioJobPayload['mp3Bitrate'];
export type TrimRange = StudioJobPayload['trim'];
