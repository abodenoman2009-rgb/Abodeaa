import { z } from 'zod';

export const TrimSchema = z
  .object({
    start: z.number().finite().min(0, 'وقت البداية يجب أن يكون 0 أو أكثر'),
    end: z.number().finite().positive('وقت النهاية يجب أن يكون أكبر من 0'),
  })
  .refine((t) => t.end > t.start + 0.05, {
    message: 'يجب أن يكون وقت النهاية أكبر من وقت البداية بنصف عُشر ثانية على الأقل',
  });

export const EchoSchema = z.object({
  mix: z.number().finite().min(0).max(1),
  delay: z.number().finite().min(0.05).max(1),
  feedback: z.number().finite().min(0).max(0.85),
});

export const TremoloSchema = z.object({
  depth: z.number().finite().min(0).max(1),
  rate: z.number().finite().min(0.5).max(15),
});

export const RobotSchema = z.object({
  mix: z.number().finite().min(0).max(1),
  freq: z.number().finite().min(20).max(400),
});

export const EqSchema = z.tuple([
  z.number().finite().min(-12).max(12),
  z.number().finite().min(-12).max(12),
  z.number().finite().min(-12).max(12),
  z.number().finite().min(-12).max(12),
  z.number().finite().min(-12).max(12),
]);

export const EffectSettingsSchema = z.object({
  trim: TrimSchema,
  volume: z.number().finite().min(0).max(2),
  speed: z.number().finite().min(0.5).max(2),
  pitchSemitones: z.number().finite().min(-12).max(12),
  denoise: z.number().finite().min(0).max(1),
  clean: z.boolean(),
  normalize: z.boolean(),
  eq: EqSchema,
  echo: EchoSchema,
  reverb: z.number().finite().min(0).max(1),
  drive: z.number().finite().min(0).max(1),
  lowpass: z.number().finite().min(300).max(20000),
  chorus: z.number().finite().min(0).max(1),
  flanger: z.number().finite().min(0).max(1),
  tremolo: TremoloSchema,
  robot: RobotSchema,
  pan: z.number().finite().min(-1).max(1),
  fadeIn: z.number().finite().min(0).max(10),
  fadeOut: z.number().finite().min(0).max(10),
});

export type EffectSettings = z.infer<typeof EffectSettingsSchema>;
export type TrimRange = z.infer<typeof TrimSchema>;
export type ExportFormat = 'mp3' | 'wav' | 'mp4';
export type Mp3Bitrate = 192 | 320;

export const JobOptionsSchema = z.object({
  format: z.enum(['mp3', 'wav', 'mp4']),
  mp3Bitrate: z.union([z.literal(192), z.literal(320)]).default(192),
  settings: EffectSettingsSchema,
});

export type JobOptions = z.infer<typeof JobOptionsSchema>;

export interface PresetItem {
  id: string;
  name: string;
  description: string;
  patch: Partial<Omit<EffectSettings, 'trim'>>;
}

export const DEFAULT_EFFECT_SETTINGS: EffectSettings = {
  trim: { start: 0, end: 60 },
  volume: 1.0,
  speed: 1.0,
  pitchSemitones: 0,
  denoise: 0,
  clean: false,
  normalize: false,
  eq: [0, 0, 0, 0, 0],
  echo: { mix: 0, delay: 0.3, feedback: 0.35 },
  reverb: 0,
  drive: 0,
  lowpass: 20000,
  chorus: 0,
  flanger: 0,
  tremolo: { depth: 0, rate: 5 },
  robot: { mix: 0, freq: 60 },
  pan: 0,
  fadeIn: 0,
  fadeOut: 0,
};

export function cloneEffectSettings(settings: EffectSettings): EffectSettings {
  return {
    ...settings,
    trim: { ...settings.trim },
    eq: [...settings.eq] as [number, number, number, number, number],
    echo: { ...settings.echo },
    tremolo: { ...settings.tremolo },
    robot: { ...settings.robot },
  };
}

export function applyPresetPatch(
  current: EffectSettings,
  preset: PresetItem
): EffectSettings {
  const base = cloneEffectSettings(DEFAULT_EFFECT_SETTINGS);
  const p = preset.patch;
  return {
    ...base,
    ...p,
    trim: { ...current.trim },
    fadeIn: current.fadeIn,
    fadeOut: current.fadeOut,
    eq: p.eq
      ? ([...p.eq] as [number, number, number, number, number])
      : base.eq,
    echo: p.echo ? { ...base.echo, ...p.echo } : base.echo,
    tremolo: p.tremolo ? { ...base.tremolo, ...p.tremolo } : base.tremolo,
    robot: p.robot ? { ...base.robot, ...p.robot } : base.robot,
  };
}
