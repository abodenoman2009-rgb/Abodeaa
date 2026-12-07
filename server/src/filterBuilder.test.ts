import { describe, expect, it } from 'vitest';
import { DEFAULT_EFFECT_SETTINGS, cloneEffectSettings } from '../../shared/settings';
import { buildAtempoChain, buildFfmpegAudioGraph } from './filterBuilder';

describe('buildFfmpegAudioGraph', () => {
  it('skips all inactive effect filters on default settings', () => {
    const s = cloneEffectSettings(DEFAULT_EFFECT_SETTINGS);
    s.trim = { start: 0, end: 20 };
    const result = buildFfmpegAudioGraph({
      settings: s,
      sampleRate: 44100,
      inputDuration: 20,
      supportsRubberband: true,
      isVideoOutput: false,
    });

    expect(result.filterComplex).toBeNull();
    expect(result.simpleAf).toBe('aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo');
    expect(result.hasAudioTail).toBe(false);
  });

  it('emits filters in exact 10-step order and adds apad tail for echo/reverb', () => {
    const s = cloneEffectSettings(DEFAULT_EFFECT_SETTINGS);
    s.trim = { start: 2, end: 15 };
    s.denoise = 0.5;
    s.clean = true;
    s.eq = [4, 2, 0, -2, 3];
    s.speed = 1.25;
    s.pitchSemitones = 3;
    s.drive = 0.4;
    s.lowpass = 6000;
    s.chorus = 0.5;
    s.flanger = 0.4;
    s.tremolo = { depth: 0.6, rate: 4 };
    s.echo = { mix: 0.5, delay: 0.3, feedback: 0.4 };
    s.reverb = 0.6;
    s.pan = -0.3;
    s.fadeIn = 0.5;
    s.fadeOut = 0.8;
    s.volume = 1.2;
    s.normalize = true;

    const result = buildFfmpegAudioGraph({
      settings: s,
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
      'bass=g=4.00',
      'equalizer=f=230',
      'treble=g=3.00',
      'asetrate=55125',
      'rubberband=pitch=',
      'asoftclip=',
      'lowpass=f=6000',
      'chorus=',
      'flanger=',
      'tremolo=',
      'aecho=0.85:',
      'aecho=0.8:',
      'apad=pad_dur=2.5',
      'stereotools=balance_out=-0.300',
      'afade=t=in',
      'afade=t=out',
      'volume=1.200',
      'loudnorm=',
    ];

    let lastPos = -1;
    for (const token of tokens) {
      const idx = af.indexOf(token);
      expect(idx, `Missing token ${token} in ${af}`).toBeGreaterThan(lastPos);
      lastPos = idx;
    }
    expect(af).not.toContain('equalizer=f=910');
    expect(result.hasAudioTail).toBe(true);
  });

  it('falls back to asetrate + aresample + atempo when rubberband is unavailable', () => {
    const s = cloneEffectSettings(DEFAULT_EFFECT_SETTINGS);
    s.trim = { start: 0, end: 10 };
    s.pitchSemitones = 7;

    const result = buildFfmpegAudioGraph({
      settings: s,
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

  it('builds complex filter graph with aevalsrc + amultiply + amix when robot.mix > 0', () => {
    const s = cloneEffectSettings(DEFAULT_EFFECT_SETTINGS);
    s.trim = { start: 0, end: 10 };
    s.robot = { mix: 0.75, freq: 85 };

    const result = buildFfmpegAudioGraph({
      settings: s,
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

  it('omits apad tail and atrim in -af when exporting video (-c:v copy)', () => {
    const s = cloneEffectSettings(DEFAULT_EFFECT_SETTINGS);
    s.trim = { start: 1, end: 10 };
    s.echo = { mix: 0.5, delay: 0.3, feedback: 0.4 };

    const result = buildFfmpegAudioGraph({
      settings: s,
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
});
