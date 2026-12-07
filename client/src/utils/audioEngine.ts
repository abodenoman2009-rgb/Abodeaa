import type { EffectSettings } from '@shared/settings';
import { EQ_BANDS, buildDistortionCurve } from './clientUtils';

export interface AudioGraphHandle {
  input: GainNode;
  out: GainNode;
  fade: GainNode;
  apply: (settings: EffectSettings, isComparingOriginal: boolean) => void;
}

function createImpulseResponse(ctx: BaseAudioContext): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * 2.4);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, 2.6);
    }
  }
  return buffer;
}

export function createAudioGraph(ctx: BaseAudioContext): AudioGraphHandle {
  const makeFilter = (type: BiquadFilterType, freq: number): BiquadFilterNode => {
    const node = ctx.createBiquadFilter();
    node.type = type;
    node.frequency.value = freq;
    return node;
  };

  const input = ctx.createGain();
  const dryBypass = ctx.createGain();
  const wetOutput = ctx.createGain();
  dryBypass.gain.value = 0;
  wetOutput.gain.value = 1;

  const out = ctx.createGain();
  input.connect(dryBypass);
  dryBypass.connect(out);
  wetOutput.connect(out);

  // Denoise & clean pre-conditioning
  const hp = makeFilter('highpass', 10);
  const denoiseLp = makeFilter('lowpass', 20000);
  const bands = EQ_BANDS.map((band, index) => {
    const type: BiquadFilterType =
      index === 0 ? 'lowshelf' : index === EQ_BANDS.length - 1 ? 'highshelf' : 'peaking';
    const node = makeFilter(type, band.freqHz);
    node.Q.value = 1;
    return node;
  });

  const comp = ctx.createDynamicsCompressor();
  const normMakeup = ctx.createGain();
  const bus = ctx.createGain();
  const fade = ctx.createGain();
  const masterGain = ctx.createGain();

  const delayNode = ctx.createDelay(1.5);
  const fbGain = ctx.createGain();
  const echoGain = ctx.createGain();
  const convolver = ctx.createConvolver();
  const reverbGain = ctx.createGain();
  convolver.buffer = createImpulseResponse(ctx);

  input.connect(hp);
  hp.connect(denoiseLp);

  let chain: AudioNode = denoiseLp;
  for (const band of bands) {
    chain.connect(band);
    chain = band;
  }
  chain.connect(comp);
  comp.connect(normMakeup);

  const ws = ctx.createWaveShaper();
  ws.oversample = '4x';
  const lp = makeFilter('lowpass', 20000);
  const tremGain = ctx.createGain();
  const sumGain = ctx.createGain();
  const ringDry = ctx.createGain();
  const ringWet = ctx.createGain();
  const ringScale = ctx.createGain();
  const panner = ctx.createStereoPanner();

  const makeOsc = (freq: number): OscillatorNode => {
    const osc = ctx.createOscillator();
    osc.frequency.value = freq;
    osc.start();
    return osc;
  };

  // Tremolo LFO
  const tremOsc = makeOsc(5);
  const tremDepth = ctx.createGain();
  tremOsc.connect(tremDepth);
  tremDepth.connect(tremGain.gain);

  // Robot / Ring Modulator
  const ringOsc = makeOsc(60);
  ringWet.gain.value = 0;
  ringOsc.connect(ringScale);
  ringScale.connect(ringWet.gain);

  // Chorus
  const chorusDelay = ctx.createDelay(0.1);
  const chorusMix = ctx.createGain();
  const chorusOsc = makeOsc(0.8);
  const chorusDepth = ctx.createGain();
  chorusDelay.delayTime.value = 0.025;
  chorusOsc.connect(chorusDepth);
  chorusDepth.gain.value = 0.004;
  chorusDepth.connect(chorusDelay.delayTime);

  // Flanger
  const flangeDelay = ctx.createDelay(0.1);
  const flangeMix = ctx.createGain();
  const flangeFb = ctx.createGain();
  const flangeOsc = makeOsc(0.3);
  const flangeDepth = ctx.createGain();
  flangeDelay.delayTime.value = 0.004;
  flangeOsc.connect(flangeDepth);
  flangeDepth.gain.value = 0.002;
  flangeDepth.connect(flangeDelay.delayTime);

  // Routing
  normMakeup.connect(ws);
  ws.connect(lp);
  lp.connect(tremGain);
  tremGain.connect(ringDry);
  tremGain.connect(ringWet);
  ringDry.connect(sumGain);
  ringWet.connect(sumGain);

  sumGain.connect(fade);
  sumGain.connect(chorusDelay);
  chorusDelay.connect(chorusMix);
  chorusMix.connect(fade);

  sumGain.connect(flangeDelay);
  flangeDelay.connect(flangeMix);
  flangeMix.connect(fade);
  flangeDelay.connect(flangeFb);
  flangeFb.connect(flangeDelay);

  fade.connect(panner);
  panner.connect(bus);

  bus.connect(masterGain);
  bus.connect(delayNode);
  delayNode.connect(echoGain);
  echoGain.connect(masterGain);
  delayNode.connect(fbGain);
  fbGain.connect(delayNode);

  bus.connect(convolver);
  convolver.connect(reverbGain);
  reverbGain.connect(masterGain);

  masterGain.connect(wetOutput);

  return {
    input,
    out,
    fade,
    apply(s: EffectSettings, isComparingOriginal: boolean) {
      dryBypass.gain.value = isComparingOriginal ? 1 : 0;
      wetOutput.gain.value = isComparingOriginal ? 0 : 1;

      const hpFreq = s.clean ? 90 : s.denoise > 0 ? 45 + s.denoise * 65 : 10;
      hp.frequency.value = hpFreq;
      denoiseLp.frequency.value = s.denoise > 0 ? 19000 - s.denoise * 6500 : 20000;

      const compActive = s.clean || s.normalize;
      comp.threshold.value = compActive ? (s.normalize ? -24 : -28) : 0;
      comp.ratio.value = compActive ? 4 : 1;
      comp.knee.value = 20;
      normMakeup.gain.value = s.normalize ? 1.25 : 1.0;

      bands.forEach((b, i) => {
        b.gain.value = s.eq[i];
      });

      delayNode.delayTime.value = s.echo.delay;
      fbGain.gain.value = s.echo.feedback;
      echoGain.gain.value = s.echo.mix;
      reverbGain.gain.value = s.reverb * 1.4;
      masterGain.gain.value = s.volume * 0.85;

      ws.curve = s.drive > 0 ? buildDistortionCurve(s.drive) : null;
      lp.frequency.value = s.lowpass;

      tremGain.gain.value = 1 - s.tremolo.depth / 2;
      tremDepth.gain.value = s.tremolo.depth / 2;
      tremOsc.frequency.value = s.tremolo.rate;

      ringScale.gain.value = s.robot.mix;
      ringDry.gain.value = 1 - s.robot.mix * 0.7;
      ringOsc.frequency.value = s.robot.freq;

      chorusMix.gain.value = s.chorus * 0.7;
      flangeMix.gain.value = s.flanger * 0.7;
      flangeFb.gain.value = s.flanger * 0.6;
      panner.pan.value = s.pan;
    },
  };
}

export function scheduleFades(
  graph: AudioGraphHandle,
  settings: EffectSettings,
  startTime: number,
  fromSec: number,
  toSec: number,
  withFadeIn: boolean
): void {
  const len = Math.max(0.01, (toSec - fromSec) / settings.speed);
  const param = graph.fade.gain;
  param.cancelScheduledValues(0);
  param.setValueAtTime(withFadeIn && settings.fadeIn > 0 ? 0 : 1, startTime);
  if (withFadeIn && settings.fadeIn > 0) {
    param.linearRampToValueAtTime(1, startTime + Math.min(settings.fadeIn, len));
  }
  if (settings.fadeOut > 0 && len > settings.fadeOut) {
    param.setValueAtTime(1, startTime + len - settings.fadeOut);
    param.linearRampToValueAtTime(0, startTime + len);
  }
}

export function createDemoAudioBuffer(ctx: AudioContext): AudioBuffer {
  const durationSec = 6.4;
  const sampleRate = ctx.sampleRate || 44100;
  const length = Math.floor(sampleRate * durationSec);
  const buffer = ctx.createBuffer(2, length, sampleRate);
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);

  const notes = [
    { start: 0.0, dur: 0.9, freq: 293.66 },
    { start: 0.85, dur: 0.75, freq: 311.13 },
    { start: 1.55, dur: 0.95, freq: 369.99 },
    { start: 2.45, dur: 0.8, freq: 392.0 },
    { start: 3.2, dur: 1.0, freq: 440.0 },
    { start: 4.15, dur: 0.75, freq: 392.0 },
    { start: 4.85, dur: 1.45, freq: 293.66 },
  ];

  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    let sampleL = 0;
    let sampleR = 0;

    const droneEnv = Math.min(1, t / 0.4) * Math.min(1, (durationSec - t) / 0.6);
    sampleL +=
      0.14 *
      droneEnv *
      (Math.sin(2 * Math.PI * 146.83 * t) + 0.35 * Math.sin(2 * Math.PI * 220 * t));
    sampleR +=
      0.14 *
      droneEnv *
      (Math.sin(2 * Math.PI * 146.83 * t + 0.25) + 0.35 * Math.sin(2 * Math.PI * 220 * t + 0.15));

    for (const note of notes) {
      if (t >= note.start && t <= note.start + note.dur) {
        const localT = t - note.start;
        const attack = Math.min(1, localT / 0.04);
        const decay = Math.exp(-localT * 3.1);
        const tail = Math.min(1, (note.dur - localT) / 0.08);
        const env = attack * decay * tail;

        const vibrato = 1 + 0.004 * Math.sin(2 * Math.PI * 5.2 * localT);
        const f = note.freq * vibrato;
        const tone =
          0.55 * Math.sin(2 * Math.PI * f * localT) +
          0.28 * Math.sin(2 * Math.PI * f * 2 * localT) +
          0.12 * Math.sin(2 * Math.PI * f * 3 * localT) +
          0.05 * Math.sin(2 * Math.PI * f * 4 * localT);

        sampleL += env * tone * 0.48;
        sampleR += env * tone * 0.46;
      }
    }

    const beatPos = t % 0.8;
    if (beatPos < 0.09) {
      const pEnv = Math.exp(-beatPos * 42);
      const thump = Math.sin(2 * Math.PI * (110 - beatPos * 450) * beatPos) * pEnv * 0.22;
      sampleL += thump;
      sampleR += thump;
    }

    left[i] = Math.max(-0.95, Math.min(0.95, sampleL));
    right[i] = Math.max(-0.95, Math.min(0.95, sampleR));
  }

  return buffer;
}

export function audioBufferToWavBlob(buffer: AudioBuffer): Blob {
  const numChannels = Math.min(2, buffer.numberOfChannels);
  const sampleRate = buffer.sampleRate;
  const length = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataByteLength = length * blockAlign;
  const arrayBuffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(arrayBuffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataByteLength, true);

  const left = buffer.getChannelData(0);
  const right = numChannels > 1 ? buffer.getChannelData(1) : left;
  let offset = 44;
  for (let i = 0; i < length; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    view.setInt16(offset, l < 0 ? l * 0x8000 : l * 0x7fff, true);
    offset += 2;
    if (numChannels > 1) {
      const r = Math.max(-1, Math.min(1, right[i]));
      view.setInt16(offset, r < 0 ? r * 0x8000 : r * 0x7fff, true);
      offset += 2;
    }
  }

  return new Blob([arrayBuffer], { type: 'audio/wav' });
}
