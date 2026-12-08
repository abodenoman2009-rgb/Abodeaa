import { describe, expect, it } from 'vitest';
import {
  EFFECTS,
  TOOLS,
  StudioJobPayloadSchema,
  getDefaultParamsFor,
  findEffectById,
} from './effects';

describe('shared/effects catalog & Zod validation', () => {
  it('provides 75+ filter effects including Yemeni Zamel, Studio Mic, Echo/Reverb, and Music presets', () => {
    expect(EFFECTS.length).toBeGreaterThanOrEqual(75);
    expect(EFFECTS[0].id).toBe('original');
    expect(EFFECTS[0].name).toBe('أصلي');

    const requiredIds = [
      'vocal-enhancer',
      'voice-clarity',
      'deep-voice',
      'treble-boost',
      'warm-voice',
      'vocal-presence',
      'noise-reduction-fx',
      'studio-reverb',
      'cathedral-reverb',
      'mountain-echo',
      'deep-echo',
      'ping-pong-echo',
      'plate-reverb',
      'room-reverb',
      'arena-reverb',
      'long-echo',
      'short-echo',
      'cinematic-reverb',
      'zamel-studio',
      'yemen-zamel-echo',
      'mountain-zamel',
      'epic-zamel',
      'powerful-vocals',
      'traditional-chant',
      'group-chorus',
      'wide-chorus',
      'cinematic-vocal',
      'concert-vocal',
      'stereo-enhancer',
      'surround-effect',
      'music-bass',
      'music-clarity',
      'deep-music',
      'cinematic-music',
      'vintage-music',
      'slow-motion-audio',
      'pitch-shift-fx',
      'vocal-separation',
      'instrumental-enhance',
    ];
    for (const id of requiredIds) {
      expect(EFFECTS.some((e) => e.id === id), `Missing filter ${id}`).toBe(true);
    }

    const echoDef = findEffectById('ping-pong-echo')!;
    expect(echoDef.params.map((p) => p.key)).toEqual([
      'echoPower',
      'echoDelay',
      'reverbTime',
      'roomSize',
      'repeatLevel',
      'mix',
    ]);
  });

  it('provides all 7 stackable tools', () => {
    expect(TOOLS.map((t) => t.id)).toEqual([
      'tool-eq',
      'tool-volume',
      'tool-speed-pitch',
      'tool-denoise',
      'tool-clean',
      'tool-normalize',
      'tool-pan',
    ]);
  });

  it('has unique IDs across EFFECTS and TOOLS and passes StudioJobPayloadSchema with defaults, m4a, and secondaryFilterId', () => {
    const all = [...EFFECTS, ...TOOLS];
    const ids = new Set(all.map((a) => a.id));
    expect(ids.size).toBe(all.length);

    for (const eff of EFFECTS) {
      const defaults = getDefaultParamsFor(eff);
      const parsed = StudioJobPayloadSchema.safeParse({
        format: 'mp3',
        mp3Bitrate: 192,
        trim: { start: 0, end: 10 },
        fadeIn: 0,
        fadeOut: 0,
        activeFilterId: eff.id,
        filterParams: defaults,
        activeTools: [],
      });
      expect(parsed.success, `Effect "${eff.id}" failed payload validation`).toBe(true);
    }

    const layered = StudioJobPayloadSchema.safeParse({
      format: 'm4a',
      mp3Bitrate: 192,
      trim: { start: 0, end: 25 },
      fadeIn: 0,
      fadeOut: 0,
      activeFilterId: 'zamel-studio',
      filterParams: getDefaultParamsFor(findEffectById('zamel-studio')!),
      secondaryFilterId: 'mountain-echo',
      secondaryFilterParams: getDefaultParamsFor(findEffectById('mountain-echo')!),
      activeTools: [],
    });
    expect(layered.success).toBe(true);

    for (const tool of TOOLS) {
      const defaults = getDefaultParamsFor(tool);
      const parsed = StudioJobPayloadSchema.safeParse({
        format: 'wav',
        mp3Bitrate: 320,
        trim: { start: 0, end: 15 },
        fadeIn: 0.5,
        fadeOut: 0.5,
        activeFilterId: 'original',
        filterParams: {},
        activeTools: [{ id: tool.id, params: defaults }],
      });
      expect(parsed.success, `Tool "${tool.id}" failed payload validation`).toBe(true);
    }
  });

  it('rejects unknown filter IDs, unknown secondaryFilterId, out-of-range params, and invalid trim', () => {
    expect(
      StudioJobPayloadSchema.safeParse({
        format: 'mp3',
        mp3Bitrate: 192,
        trim: { start: 0, end: 10 },
        fadeIn: 0,
        fadeOut: 0,
        activeFilterId: 'nonexistent-filter',
        filterParams: {},
        activeTools: [],
      }).success
    ).toBe(false);

    expect(
      StudioJobPayloadSchema.safeParse({
        format: 'm4a',
        mp3Bitrate: 192,
        trim: { start: 0, end: 10 },
        fadeIn: 0,
        fadeOut: 0,
        activeFilterId: 'zamel-studio',
        filterParams: {},
        secondaryFilterId: 'unknown-second-layer',
        activeTools: [],
      }).success
    ).toBe(false);

    expect(
      StudioJobPayloadSchema.safeParse({
        format: 'mp3',
        mp3Bitrate: 192,
        trim: { start: 0, end: 10 },
        fadeIn: 0,
        fadeOut: 0,
        activeFilterId: 'mic-echo',
        filterParams: { mix: 5 },
        activeTools: [],
      }).success
    ).toBe(false);

    expect(
      StudioJobPayloadSchema.safeParse({
        format: 'mp3',
        mp3Bitrate: 192,
        trim: { start: 10, end: 5 },
        fadeIn: 0,
        fadeOut: 0,
        activeFilterId: 'original',
        filterParams: {},
        activeTools: [],
      }).success
    ).toBe(false);

    expect(findEffectById('tool-eq')?.name).toBe('الموازن');
  });
});
