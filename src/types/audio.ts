export type NumericEffectKey =
  | 'vol'
  | 'rate'
  | 'fin'
  | 'fout'
  | 'echo'
  | 'delay'
  | 'fb'
  | 'reverb'
  | 'drive'
  | 'lp'
  | 'chorus'
  | 'flange'
  | 'trem'
  | 'tfreq'
  | 'ring'
  | 'rfreq'
  | 'pan';

export interface AudioEffectSettings {
  vol: number;
  rate: number;
  eq: [number, number, number, number, number];
  echo: number;
  delay: number;
  fb: number;
  reverb: number;
  clean: boolean;
  fin: number;
  fout: number;
  drive: number;
  lp: number;
  chorus: number;
  flange: number;
  trem: number;
  tfreq: number;
  ring: number;
  rfreq: number;
  pan: number;
}

export type PresetPatch = Partial<AudioEffectSettings>;

export interface PresetDefinition {
  name: string;
  description: string;
  patch: PresetPatch;
}

export type TabId = 'fx' | 'tone' | 'eq' | 'echo' | 'mod' | 'out';

export type SliderGroupId = 'tone' | 'echo' | 'mod';

export interface SliderConfig {
  group: SliderGroupId;
  key: NumericEffectKey;
  label: string;
  min: number;
  max: number;
  step: number;
}

export interface EqBandConfig {
  freqLabel: string;
  freqHz: number;
  name: string;
}

export type ExportFormat = 'mp3' | 'wav' | 'm4a';

export interface TrimRange {
  start: number; // 0..1 normalized
  end: number;   // 0..1 normalized
}
