import { describe, expect, it } from 'vitest';
import presets from './presets.json';
import {
  DEFAULT_EFFECT_SETTINGS,
  EffectSettingsSchema,
  JobOptionsSchema,
  applyPresetPatch,
  type PresetItem,
} from './settings';

describe('EffectSettings Zod validation & presets', () => {
  it('validates DEFAULT_EFFECT_SETTINGS cleanly', () => {
    const res = EffectSettingsSchema.safeParse(DEFAULT_EFFECT_SETTINGS);
    expect(res.success).toBe(true);
  });

  it('includes at least 30 presets and every preset produces valid settings', () => {
    const list = presets as PresetItem[];
    expect(list.length).toBeGreaterThanOrEqual(30);
    expect(list[0].name).toBe('الأصلي');

    for (const preset of list) {
      const merged = applyPresetPatch(DEFAULT_EFFECT_SETTINGS, preset);
      const parsed = EffectSettingsSchema.safeParse(merged);
      expect(parsed.success, `Preset "${preset.name}" failed schema`).toBe(true);
    }
  });

  it('rejects out-of-range volume, pitch, speed, eq, and invalid trim', () => {
    expect(
      EffectSettingsSchema.safeParse({ ...DEFAULT_EFFECT_SETTINGS, volume: 3 }).success
    ).toBe(false);
    expect(
      EffectSettingsSchema.safeParse({ ...DEFAULT_EFFECT_SETTINGS, speed: 0.2 }).success
    ).toBe(false);
    expect(
      EffectSettingsSchema.safeParse({ ...DEFAULT_EFFECT_SETTINGS, pitchSemitones: 18 }).success
    ).toBe(false);
    expect(
      EffectSettingsSchema.safeParse({ ...DEFAULT_EFFECT_SETTINGS, eq: [15, 0, 0, 0, 0] }).success
    ).toBe(false);
    expect(
      EffectSettingsSchema.safeParse({
        ...DEFAULT_EFFECT_SETTINGS,
        trim: { start: 10, end: 5 },
      }).success
    ).toBe(false);
  });

  it('validates JobOptionsSchema formats and MP3 bitrates', () => {
    const ok = JobOptionsSchema.safeParse({
      format: 'mp3',
      mp3Bitrate: 320,
      settings: DEFAULT_EFFECT_SETTINGS,
    });
    expect(ok.success).toBe(true);

    const badFormat = JobOptionsSchema.safeParse({
      format: 'ogg',
      mp3Bitrate: 192,
      settings: DEFAULT_EFFECT_SETTINGS,
    });
    expect(badFormat.success).toBe(false);
  });
});
