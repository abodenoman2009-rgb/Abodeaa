import { describe, expect, it } from 'vitest';
import { EFFECTS, TOOLS, getDefaultParamsFor, type StudioJobPayload } from '../../shared/effects';
import { buildAtempoChain, buildFfmpegAudioGraph } from './filterBuilder';

function makeBasePayload(overrides: Partial<StudioJobPayload> = {}): StudioJobPayload {
  return {
    format: 'mp3',
    mp3Bitrate: 192,
    trim: { start: 0, end: 20 },
    fadeIn: 0,
    fadeOut: 0,
    activeFilterId: 'original',
    filterParams: {},
    activeTools: [],
    ...overrides,
  };
}

describe('buildFfmpegAudioGraph (effects + stackable tools)', () => {
  it('emits only baseline aformat when original filter & no tools/trim/fades are active', () => {
    const result = buildFfmpegAudioGraph({
      payload: makeBasePayload(),
      sampleRate: 44100,
      inputDuration: 20,
      supportsRubberband: true,
      isVideoOutput: false,
    });

    expect(result.filterComplex).toBeNull();
    expect(result.simpleAf).toBe('aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo');
    expect(result.hasAudioTail).toBe(false);
  });

  it('orders pre-tools -> main filter -> post-tools -> fades -> apad -> volume/normalize', () => {
    const echoDef = EFFECTS.find((e) => e.id === 'mic-echo')!;
    const payload = makeBasePayload({
      trim: { start: 2, end: 15 },
      fadeIn: 0.5,
      fadeOut: 0.8,
      activeFilterId: echoDef.id,
      filterParams: getDefaultParamsFor(echoDef),
      activeTools: [
        { id: 'tool-denoise', params: { amount: 0.5 } },
        { id: 'tool-clean', params: { strength: 0.7 } },
        { id: 'tool-eq', params: { b60: 4, b230: 2, b910: 0, b3600: -2, b14000: 3 } },
        { id: 'tool-speed-pitch', params: { speed: 1.25, pitch: 3 } },
        { id: 'tool-pan', params: { pan: -0.3 } },
        { id: 'tool-volume', params: { volume: 1.2 } },
        { id: 'tool-normalize', params: { target: 0.8 } },
      ],
    });

    const result = buildFfmpegAudioGraph({
      payload,
      sampleRate: 44100,
      inputDuration: 20,
      supportsRubberband: true,
      isVideoOutput: false,
    });

    expect(result.filterComplex).toBeNull();
    const af = result.simpleAf || '';
    const tokens = [
      'atrim=start=2.000:end=15.000',
      'afftdn=',
      'highpass=f=90',
      'acompressor=',
      'aecho=',
      'bass=g=4.0',
      'equalizer=f=230',
      'treble=g=3.0',
      'asetrate=55125',
      'rubberband=pitch=',
      'stereotools=balance_out=-0.300',
      'afade=t=in',
      'afade=t=out',
      'apad=pad_dur=2.5',
      'volume=1.200',
      'loudnorm=',
    ];

    let lastPos = -1;
    for (const token of tokens) {
      const idx = af.indexOf(token);
      expect(idx, `Missing or out-of-order token ${token} in ${af}`).toBeGreaterThan(lastPos);
      lastPos = idx;
    }
    expect(af).not.toContain('equalizer=f=910');
    expect(result.hasAudioTail).toBe(true);
  });

  it('falls back to asetrate + aresample + atempo when rubberband is unavailable', () => {
    const payload = makeBasePayload({
      trim: { start: 0, end: 10 },
      activeTools: [{ id: 'tool-speed-pitch', params: { speed: 1, pitch: 7 } }],
    });

    const result = buildFfmpegAudioGraph({
      payload,
      sampleRate: 48000,
      inputDuration: 10,
      supportsRubberband: false,
      isVideoOutput: false,
    });

    expect(result.simpleAf).not.toContain('rubberband');
    expect(result.simpleAf).toContain('asetrate=');
    expect(result.simpleAf).toContain('aresample=48000');
    expect(result.simpleAf).toContain('atempo=');
  });

  it('chains atempo cleanly when tempo factor exceeds [0.5, 2.0]', () => {
    expect(buildAtempoChain(0.3)).toEqual(['atempo=0.5', 'atempo=0.60000']);
    expect(buildAtempoChain(3.0)).toEqual(['atempo=2.0', 'atempo=1.50000']);
  });

  it('builds complex filter graph with aevalsrc + amultiply + amix when robot filter is active', () => {
    const robotDef = EFFECTS.find((e) => e.id === 'robot')!;
    const payload = makeBasePayload({
      trim: { start: 0, end: 10 },
      activeFilterId: robotDef.id,
      filterParams: { ...getDefaultParamsFor(robotDef), freq: 85, mix: 0.75 },
    });

    const result = buildFfmpegAudioGraph({
      payload,
      sampleRate: 44100,
      inputDuration: 10,
      supportsRubberband: true,
      isVideoOutput: false,
    });

    expect(result.simpleAf).toBeNull();
    expect(result.filterComplex).toContain('aevalsrc=sin(2*PI*85*t)');
    expect(result.filterComplex).toContain('amultiply[wet]');
    expect(result.filterComplex).toContain('amix=inputs=2:duration=first:normalize=0');
    expect(result.filterComplex).toContain('[aout]');
  });

  it('generates valid FFmpeg filters for every single filter effect and tool', () => {
    for (const def of [...EFFECTS, ...TOOLS]) {
      const payload =
        def.kind === 'filter'
          ? makeBasePayload({ activeFilterId: def.id, filterParams: getDefaultParamsFor(def) })
          : makeBasePayload({ activeTools: [{ id: def.id, params: getDefaultParamsFor(def) }] });
      const res = buildFfmpegAudioGraph({
        payload,
        sampleRate: 44100,
        inputDuration: 12,
        supportsRubberband: true,
        isVideoOutput: false,
      });
      expect(res.simpleAf || res.filterComplex).toBeTruthy();
      expect(res.simpleAf ?? res.filterComplex).not.toContain('aflanger');
    }
  });

  it('omits apad tail and atrim in -af when exporting video (-c:v copy)', () => {
    const echoDef = EFFECTS.find((e) => e.id === 'mic-echo')!;
    const result = buildFfmpegAudioGraph({
      payload: makeBasePayload({
        trim: { start: 1, end: 10 },
        activeFilterId: echoDef.id,
        filterParams: getDefaultParamsFor(echoDef),
      }),
      sampleRate: 44100,
      inputDuration: 20,
      supportsRubberband: true,
      isVideoOutput: true,
    });

    expect(result.hasAudioTail).toBe(false);
    expect(result.simpleAf).not.toContain('apad=');
    expect(result.simpleAf).not.toContain('atrim=');
    expect(result.simpleAf).toContain('aecho=');
  });

  it('layers secondaryFilterId after primary filter and extends tail/duration properly', () => {
    const zamelDef = EFFECTS.find((e) => e.id === 'zamel-studio')!;
    const echoDef = EFFECTS.find((e) => e.id === 'ping-pong-echo')!;
    const result = buildFfmpegAudioGraph({
      payload: makeBasePayload({
        activeFilterId: zamelDef.id,
        filterParams: getDefaultParamsFor(zamelDef),
        secondaryFilterId: echoDef.id,
        secondaryFilterParams: getDefaultParamsFor(echoDef),
      }),
      sampleRate: 44100,
      inputDuration: 20,
      supportsRubberband: true,
      isVideoOutput: false,
    });

    expect(result.filterComplex).toBeNull();
    const af = result.simpleAf || '';
    expect(af).toContain('extrastereo=m=');
    expect(af).toContain('aecho=0.84:');
    expect(result.hasAudioTail).toBe(true);
  });

  it('accounts for slow-motion-audio speed multiplier in expectedOutputDuration', () => {
    const slowDef = EFFECTS.find((e) => e.id === 'slow-motion-audio')!;
    const result = buildFfmpegAudioGraph({
      payload: makeBasePayload({
        trim: { start: 0, end: 10 },
        activeFilterId: slowDef.id,
        filterParams: { speed: 0.8, reverb: 0.5, bass: 4 },
      }),
      sampleRate: 44100,
      inputDuration: 10,
      supportsRubberband: true,
      isVideoOutput: false,
    });

    // 10s / 0.8 = 12.5s + 2.5s reverb tail = 15s
    expect(result.expectedOutputDuration).toBeCloseTo(15, 2);
  });
});
