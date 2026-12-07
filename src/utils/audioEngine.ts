import { Mp3Encoder } from '@breezystack/lamejs';
import type { AudioEffectSettings, ExportFormat } from '../types/audio';
import {
  EQ_BANDS,
  buildDistortionCurve,
  encodeWavBytes,
} from './audioPresets';
import { encodeM4aWithFfmpeg } from './videoExtractor';

export interface AudioGraphHandle {
  input: AudioNode;
  out: GainNode;
  fade: GainNode;
  apply: (settings: AudioEffectSettings) => void;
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

  const hp = makeFilter('highpass', 10);
  const bands = EQ_BANDS.map((band, index) => {
    const type: BiquadFilterType =
      index === 0 ? 'lowshelf' : index === EQ_BANDS.length - 1 ? 'highshelf' : 'peaking';
    const node = makeFilter(type, band.freqHz);
    node.Q.value = 1;
    return node;
  });

  const comp = ctx.createDynamicsCompressor();
  const bus = ctx.createGain();
  const fade = ctx.createGain();
  const out = ctx.createGain();

  const delayNode = ctx.createDelay(1.5);
  const fbGain = ctx.createGain();
  const echoGain = ctx.createGain();
  const convolver = ctx.createConvolver();
  const reverbGain = ctx.createGain();
  convolver.buffer = createImpulseResponse(ctx);

  let chain: AudioNode = hp;
  for (const band of bands) {
    chain.connect(band);
    chain = band;
  }
  chain.connect(comp);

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

  // Ring Modulator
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
  comp.connect(ws);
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

  bus.connect(out);
  bus.connect(delayNode);
  delayNode.connect(echoGain);
  echoGain.connect(out);
  delayNode.connect(fbGain);
  fbGain.connect(delayNode);

  bus.connect(convolver);
  convolver.connect(reverbGain);
  reverbGain.connect(out);

  return {
    input: hp,
    out,
    fade,
    apply(s: AudioEffectSettings) {
      hp.frequency.value = s.clean ? 90 : 10;
      comp.threshold.value = s.clean ? -28 : 0;
      comp.ratio.value = s.clean ? 4 : 1;
      comp.knee.value = 20;

      bands.forEach((b, i) => {
        b.gain.value = s.eq[i];
      });

      delayNode.delayTime.value = s.delay;
      fbGain.gain.value = s.fb;
      echoGain.gain.value = s.echo;
      reverbGain.gain.value = s.reverb * 1.4;
      out.gain.value = s.vol * 0.8;

      ws.curve = s.drive > 0 ? buildDistortionCurve(s.drive) : null;
      lp.frequency.value = s.lp;

      tremGain.gain.value = 1 - s.trem / 2;
      tremDepth.gain.value = s.trem / 2;
      tremOsc.frequency.value = s.tfreq;

      ringScale.gain.value = s.ring;
      ringDry.gain.value = 1 - s.ring * 0.7;
      ringOsc.frequency.value = s.rfreq;

      chorusMix.gain.value = s.chorus * 0.7;
      flangeMix.gain.value = s.flange * 0.7;
      flangeFb.gain.value = s.flange * 0.6;
      panner.pan.value = s.pan;
    },
  };
}

export function scheduleFades(
  graph: AudioGraphHandle,
  settings: AudioEffectSettings,
  startTime: number,
  fromSec: number,
  toSec: number,
  withFadeIn: boolean
): void {
  const len = Math.max(0.01, (toSec - fromSec) / settings.rate);
  const param = graph.fade.gain;
  param.cancelScheduledValues(0);
  param.setValueAtTime(withFadeIn && settings.fin > 0 ? 0 : 1, startTime);
  if (withFadeIn && settings.fin > 0) {
    param.linearRampToValueAtTime(1, startTime + Math.min(settings.fin, len));
  }
  if (settings.fout > 0 && len > settings.fout) {
    param.setValueAtTime(1, startTime + len - settings.fout);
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

  // Expressive harmonic phrase (D minor / Hijaz-inspired warm acoustic notes + rhythmic pulses)
  const notes = [
    { start: 0.0, dur: 0.9, freq: 293.66 }, // D4
    { start: 0.85, dur: 0.75, freq: 311.13 }, // Eb4
    { start: 1.55, dur: 0.95, freq: 369.99 }, // F#4
    { start: 2.45, dur: 0.8, freq: 392.0 }, // G4
    { start: 3.2, dur: 1.0, freq: 440.0 }, // A4
    { start: 4.15, dur: 0.75, freq: 392.0 }, // G4
    { start: 4.85, dur: 1.45, freq: 293.66 }, // D4
  ];

  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    let sampleL = 0;
    let sampleR = 0;

    // Warm drone pad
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

    // Subtle percussive pulse every 0.8s so echo/delay/reverb effects shine clearly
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

function floatToInt16(samples: Float32Array): Int16Array {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  return out;
}

export async function encodeAudioToBlob(
  audioBuffer: AudioBuffer,
  format: ExportFormat,
  onProgress: (fraction: number) => void
): Promise<Blob> {
  const sampleRate = audioBuffer.sampleRate;
  const leftFloat = audioBuffer.getChannelData(0);
  const rightFloat =
    audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : leftFloat;

  if (format === 'wav') {
    onProgress(0.6);
    const bytes = encodeWavBytes(leftFloat, rightFloat, sampleRate);
    onProgress(1);
    const arrayBuffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength
    ) as ArrayBuffer;
    return new Blob([arrayBuffer], { type: 'audio/wav' });
  }

  if (format === 'm4a') {
    return encodeM4aWithFfmpeg(audioBuffer, onProgress);
  }

  const encoder = new Mp3Encoder(2, sampleRate, 192);
  const left16 = floatToInt16(leftFloat);
  const right16 = floatToInt16(rightFloat);
  const chunks: Uint8Array[] = [];
  const blockSize = 1152 * 20;

  for (let i = 0; i < left16.length; i += blockSize) {
    const encoded = encoder.encodeBuffer(
      left16.subarray(i, i + blockSize),
      right16.subarray(i, i + blockSize)
    );
    if (encoded.length > 0) {
      chunks.push(encoded);
    }
    onProgress(Math.min(0.98, i / left16.length));
    // Yield briefly on large files so UI progress bar paints smoothly
    if (i % (blockSize * 8) === 0) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  const flushed = encoder.flush();
  if (flushed.length > 0) {
    chunks.push(flushed);
  }
  onProgress(1);

  const blobParts: BlobPart[] = chunks.map(
    (chunk) => chunk.buffer.slice(chunk.byteOffset, chunk.byteOffset + chunk.byteLength) as ArrayBuffer
  );
  return new Blob(blobParts, { type: 'audio/mpeg' });
}

export async function renderAndExportAudio(
  sourceBuffer: AudioBuffer,
  settings: AudioEffectSettings,
  startSec: number,
  endSec: number,
  format: ExportFormat,
  onStageProgress: (pct: number, message: string) => void
): Promise<Blob> {
  onStageProgress(10, 'جارٍ تطبيق التأثيرات...');

  const sampleRate = sourceBuffer.sampleRate;
  const span = Math.max(0.05, endSec - startSec);
  const tail = settings.reverb > 0 || settings.echo > 0 ? 3 : 0.2;
  const frameCount = Math.max(1, Math.ceil((span / settings.rate + tail) * sampleRate));

  const offlineCtx = new OfflineAudioContext(2, frameCount, sampleRate);
  const graph = createAudioGraph(offlineCtx);
  graph.apply(settings);
  graph.out.connect(offlineCtx.destination);

  const src = offlineCtx.createBufferSource();
  src.buffer = sourceBuffer;
  src.playbackRate.value = settings.rate;
  src.connect(graph.input);
  scheduleFades(graph, settings, 0, startSec, endSec, true);
  src.start(0, startSec, span);

  const rendered = await offlineCtx.startRendering();
  const stageMsg =
    format === 'mp3'
      ? 'جارٍ ترميز MP3...'
      : format === 'm4a'
        ? 'جارٍ ترميز M4A...'
        : 'جارٍ تجهيز WAV...';

  onStageProgress(40, stageMsg);
  await new Promise((r) => setTimeout(r, 20));

  const blob = await encodeAudioToBlob(rendered, format, (fraction) => {
    onStageProgress(40 + fraction * 60, stageMsg);
  });

  onStageProgress(100, 'تم تجهيز الملف.');
  return blob;
}
