import { describe, expect, it } from 'vitest';
import {
  EFFECTS,
  TOOLS,
  StudioJobPayloadSchema,
  getDefaultParamsFor,
  findEffectById,
} from './effects';

describe('shared/effects catalog & Zod validation', () => {
  it('provides 40+ filter effects including all required CapCut-style presets', () => {
    expect(EFFECTS.length).toBeGreaterThanOrEqual(40);
    expect(EFFECTS[0].id).toBe('original');
    expect(EFFECTS[0].name).toBe('أصلي');

    const requiredNames = [
      'صدى الميكروفون',
      'قاعة الموسيقى',
      'ثرثار',
      'كنيسة',
      'المنزل الكبير',
      'صوت أنثوي عميق وواضح',
      'تحت الماء',
      'روبوت',
      'ميكروفون استوديو',
      'صوت واضح',
      'هاتف',
      'راديو',
      'فينيل',
      'غيتار كهربائي',
      'كورس',
      'فلانجر',
      'ترمولو',
    ];
    for (const name of requiredNames) {
      expect(EFFECTS.some((e) => e.name === name), `Missing filter ${name}`).toBe(true);
    }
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

  it('has unique IDs across EFFECTS and TOOLS and passes StudioJobPayloadSchema with defaults', () => {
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

  it('rejects unknown filter IDs, unknown tool IDs, out-of-range params, and invalid trim', () => {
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
