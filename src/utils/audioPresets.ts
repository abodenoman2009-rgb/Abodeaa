import type {
  AudioEffectSettings,
  EqBandConfig,
  NumericEffectKey,
  PresetDefinition,
  SliderConfig,
  TabId,
  TrimRange,
} from '../types/audio';

export const DEFAULT_SETTINGS: AudioEffectSettings = {
  vol: 1,
  rate: 1,
  eq: [0, 0, 0, 0, 0],
  echo: 0,
  delay: 0.3,
  fb: 0.35,
  reverb: 0,
  clean: false,
  fin: 0,
  fout: 0,
  drive: 0,
  lp: 20000,
  chorus: 0,
  flange: 0,
  trem: 0,
  tfreq: 5,
  ring: 0,
  rfreq: 60,
  pan: 0,
};

export function cloneSettings(settings: AudioEffectSettings): AudioEffectSettings {
  return {
    ...settings,
    eq: [...settings.eq] as [number, number, number, number, number],
  };
}

export function applyPresetToSettings(
  current: AudioEffectSettings,
  preset: PresetDefinition
): AudioEffectSettings {
  const base = cloneSettings(DEFAULT_SETTINGS);
  const mergedEq = preset.patch.eq
    ? ([...preset.patch.eq] as [number, number, number, number, number])
    : base.eq;

  return {
    ...base,
    ...preset.patch,
    eq: mergedEq,
    fin: current.fin,
    fout: current.fout,
  };
}

export const EQ_BANDS: EqBandConfig[] = [
  { freqLabel: '60', freqHz: 60, name: 'جهير' },
  { freqLabel: '230', freqHz: 230, name: 'دافئ' },
  { freqLabel: '910', freqHz: 910, name: 'وسط' },
  { freqLabel: '3.6k', freqHz: 3600, name: 'وضوح' },
  { freqLabel: '14k', freqHz: 14000, name: 'هواء' },
];

export const SLIDER_CONFIGS: SliderConfig[] = [
  { group: 'tone', key: 'vol', label: 'مستوى الصوت', min: 0, max: 2, step: 0.01 },
  { group: 'tone', key: 'rate', label: 'السرعة والنغمة', min: 0.5, max: 2, step: 0.01 },
  { group: 'tone', key: 'fin', label: 'تلاشي البداية', min: 0, max: 5, step: 0.1 },
  { group: 'tone', key: 'fout', label: 'تلاشي النهاية', min: 0, max: 5, step: 0.1 },

  { group: 'echo', key: 'echo', label: 'قوة الصدى', min: 0, max: 1, step: 0.01 },
  { group: 'echo', key: 'delay', label: 'مدة الصدى', min: 0.05, max: 1, step: 0.01 },
  { group: 'echo', key: 'fb', label: 'تكرار الصدى', min: 0, max: 0.85, step: 0.01 },
  { group: 'echo', key: 'reverb', label: 'صدى القاعة', min: 0, max: 1, step: 0.01 },

  { group: 'mod', key: 'drive', label: 'تشويه (ديستورشن)', min: 0, max: 1, step: 0.01 },
  { group: 'mod', key: 'lp', label: 'فلتر الحدّة (أقل = أكتم)', min: 300, max: 20000, step: 100 },
  { group: 'mod', key: 'chorus', label: 'كورس (تعدد الأصوات)', min: 0, max: 1, step: 0.01 },
  { group: 'mod', key: 'flange', label: 'فلانجر (نفّاث)', min: 0, max: 1, step: 0.01 },
  { group: 'mod', key: 'trem', label: 'ترمولو (اهتزاز)', min: 0, max: 1, step: 0.01 },
  { group: 'mod', key: 'tfreq', label: 'سرعة الترمولو', min: 0.5, max: 15, step: 0.1 },
  { group: 'mod', key: 'ring', label: 'روبوت', min: 0, max: 1, step: 0.01 },
  { group: 'mod', key: 'rfreq', label: 'نغمة الروبوت', min: 20, max: 400, step: 1 },
  { group: 'mod', key: 'pan', label: 'التوازن يمين / يسار', min: -1, max: 1, step: 0.01 },
];

export const PRESETS: PresetDefinition[] = [
  { name: 'الأصلي', description: 'بدون تغيير', patch: {} },
  { name: 'صوت نقي', description: 'للكلام والبودكاست', patch: { clean: true, eq: [-2, 0, 0, 3, 2] } },
  { name: 'صوت عميق', description: 'رخيم وثقيل', patch: { rate: 0.82, eq: [8, 4, -1, -3, -4] } },
  { name: 'صوت رفيع', description: 'حاد وخفيف', patch: { rate: 1.3, eq: [-6, -3, 0, 4, 5] } },
  { name: 'صدى', description: 'تكرار واضح', patch: { echo: 0.5, delay: 0.32, fb: 0.45 } },
  { name: 'قاعة كبيرة', description: 'مساحة واسعة', patch: { reverb: 0.6 } },
  { name: 'مغارة', description: 'عميق وبعيد', patch: { reverb: 0.85, echo: 0.3, delay: 0.5, fb: 0.5, eq: [4, 2, 0, -2, -3] } },
  { name: 'راديو', description: 'قديم ومحدود', patch: { clean: true, eq: [-12, -4, 7, 3, -10] } },
  { name: 'جهير قوي', description: 'للموسيقى', patch: { eq: [10, 6, 0, 0, 1], vol: 0.9 } },
  { name: 'وضوح الصوت', description: 'أصوات أنقى', patch: { clean: true, eq: [-3, -1, 1, 5, 4] } },
  { name: 'روبوت', description: 'صوت آلي معدني', patch: { ring: 0.75, rfreq: 70, clean: true } },
  { name: 'فضائي', description: 'مركبة وفضاء', patch: { flange: 0.8, ring: 0.3, rfreq: 220, reverb: 0.4 } },
  { name: 'تحت الماء', description: 'مكتوم ومتموّج', patch: { lp: 900, chorus: 0.7, reverb: 0.3, eq: [4, 2, 0, -3, -6] } },
  { name: 'هاتف قديم', description: 'ضيق ومعدني', patch: { lp: 3400, drive: 0.1, clean: true, eq: [-12, -6, 6, 2, -12] } },
  { name: 'غيتار كهربائي', description: 'تشويه قوي', patch: { drive: 0.6, eq: [3, 0, 2, 0, -2], vol: 0.8 } },
  { name: 'كورس واسع', description: 'طبقات وعرض', patch: { chorus: 0.85, reverb: 0.2 } },
  { name: 'فلانجر نفّاث', description: 'حركة نفاثة', patch: { flange: 0.9 } },
  { name: 'ترمولو', description: 'اهتزاز إيقاعي', patch: { trem: 0.7, tfreq: 6 } },
  { name: 'مسرح', description: 'حيّ وواسع', patch: { reverb: 0.45, echo: 0.12, delay: 0.12, fb: 0.2, eq: [2, 1, 0, 2, 2] } },
  { name: 'سينمائي', description: 'ضخم ودرامي', patch: { reverb: 0.7, rate: 0.95, eq: [8, 3, -1, 1, 2] } },
  { name: 'إذاعة FM', description: 'مذيع محترف', patch: { clean: true, eq: [5, 3, 1, 2, 1], drive: 0.05 } },
  { name: 'فينيل قديم', description: 'دفء كلاسيكي', patch: { lp: 6500, drive: 0.25, eq: [2, 2, 0, -4, -8] } },
  { name: 'همس', description: 'ناعم وقريب', patch: { eq: [-8, -4, 0, 6, 8], vol: 1.3, clean: true } },
  { name: 'شيطان', description: 'مخيف وثقيل', patch: { rate: 0.6, drive: 0.4, reverb: 0.3, eq: [10, 4, 0, -3, -5] } },
  { name: 'صوت طفل', description: 'سريع ومرح', patch: { rate: 1.6, chorus: 0.3, eq: [-8, -2, 2, 4, 4] } },
  { name: 'صدى سريع', description: 'سلاب باك', patch: { echo: 0.35, delay: 0.12, fb: 0.1 } },
  { name: 'صدى دَب', description: 'متكرر وعميق', patch: { echo: 0.5, delay: 0.5, fb: 0.65, reverb: 0.3, eq: [3, 0, 0, -1, -2] } },
];

export const TABS: Array<{ id: TabId; label: string; title: string; subtitle: string }> = [
  { id: 'fx', label: 'تأثيرات', title: 'تأثيرات جاهزة', subtitle: 'اختر تأثيراً وسيُطبَّق فوراً أثناء التشغيل' },
  { id: 'tone', label: 'الصوت', title: 'الصوت', subtitle: 'المستوى والسرعة والتحسين' },
  { id: 'eq', label: 'الموازن', title: 'الموازن', subtitle: 'ارفع أو اخفض كل نطاق ترددي' },
  { id: 'echo', label: 'الصدى', title: 'الصدى والقاعة', subtitle: 'أضف عمقاً ومساحة لصوتك' },
  { id: 'mod', label: 'إبداعي', title: 'مؤثرات إبداعية', subtitle: 'تشويه، كورس، فلانجر، ترمولو، روبوت وفلتر' },
  { id: 'out', label: 'حفظ', title: 'التصدير', subtitle: 'يُحفظ الجزء المحدد بكل التأثيرات' },
];

const pct = (v: number): string => `${Math.round(v * 100)}%`;
const sec = (v: number): string => `${v.toFixed(2)} ث`;

export function formatParamValue(key: NumericEffectKey, value: number): string {
  switch (key) {
    case 'vol':
    case 'echo':
    case 'fb':
    case 'reverb':
    case 'drive':
    case 'chorus':
    case 'flange':
    case 'trem':
    case 'ring':
      return pct(value);
    case 'rate':
      return `${value.toFixed(2)}x`;
    case 'delay':
      return sec(value);
    case 'fin':
    case 'fout':
      return `${value.toFixed(1)} ث`;
    case 'tfreq':
      return `${value.toFixed(1)} هرتز`;
    case 'rfreq':
      return `${Math.round(value)} هرتز`;
    case 'lp':
      return value >= 20000 ? 'بدون فلتر' : `${Math.round(value)} هرتز`;
    case 'pan':
      if (Math.abs(value) < 0.005) return 'وسط';
      return `${value < 0 ? 'يسار ' : 'يمين '}${Math.round(Math.abs(value) * 100)}%`;
  }
}

export function formatTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function buildDistortionCurve(amount: number, samples = 1024): Float32Array<ArrayBuffer> {
  const k = amount * 120;
  const buffer = new ArrayBuffer(samples * Float32Array.BYTES_PER_ELEMENT);
  const curve = new Float32Array(buffer);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = ((1 + k) * x) / (1 + k * Math.abs(x));
  }
  return curve;
}

export function computeWaveformPeaks(channelData: Float32Array, bins = 600): number[] {
  if (channelData.length === 0 || bins <= 0) return [];
  const stepSize = Math.max(1, Math.floor(channelData.length / bins));
  const stride = Math.max(1, stepSize >> 6);
  const raw: number[] = [];
  for (let i = 0; i < bins; i++) {
    let maxVal = 0;
    const baseIdx = i * stepSize;
    for (let j = 0; j < stepSize; j += stride) {
      const val = Math.abs(channelData[baseIdx + j] || 0);
      if (val > maxVal) maxVal = val;
    }
    raw.push(maxVal);
  }
  const peakMax = Math.max(...raw, 0.01);
  return raw.map((p) => p / peakMax);
}

export function clampSelection(range: TrimRange, handle: 'start' | 'end', nextFrac: number): TrimRange {
  const clamped = Math.max(0, Math.min(1, nextFrac));
  const minGap = 0.01;
  if (handle === 'start') {
    return {
      start: Math.min(clamped, range.end - minGap),
      end: range.end,
    };
  }
  return {
    start: range.start,
    end: Math.max(clamped, range.start + minGap),
  };
}

export function buildExportFilename(originalName: string, ext: 'mp3' | 'wav' | 'm4a'): string {
  const base = (originalName || 'audio').replace(/\.[^.]+$/, '').trim() || 'audio';
  return `${base}-صدى.${ext}`;
}

const VIDEO_EXTENSIONS = new Set([
  'mp4',
  'mov',
  'm4v',
  'webm',
  'mkv',
  'avi',
  '3gp',
  '3g2',
  'ogv',
  'ts',
  'mts',
  'm2ts',
  'flv',
  'wmv',
  'mpg',
  'mpeg',
]);

export function isVideoFile(file: { name: string; type?: string }): boolean {
  const mime = (file.type || '').toLowerCase();
  if (mime.startsWith('video/')) return true;
  if (mime.startsWith('audio/')) return false;
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  return VIDEO_EXTENSIONS.has(ext);
}

export function buildExtractedAudioName(videoName: string): string {
  const base = (videoName || 'فيديو').replace(/\.[^.]+$/, '').trim() || 'فيديو';
  return `${base} (صوت مستخرج).wav`;
}

export function detectNoAudioFromLogs(logs: string[]): boolean {
  const combined = logs.join('\n').toLowerCase();
  if (
    combined.includes('matches no streams') ||
    combined.includes('does not contain any stream') ||
    combined.includes('no audio')
  ) {
    return true;
  }
  const hasInputMetadata = combined.includes('input #0');
  const hasAudioStream = /stream #\d+:\d+.*audio:/i.test(combined);
  return hasInputMetadata && !hasAudioStream;
}

export type AudioTrackProbeResult = 'has-audio' | 'no-audio' | 'unknown';

export function inspectMp4BufferForAudio(bytes: Uint8Array): AudioTrackProbeResult {
  if (bytes.length < 16) return 'unknown';

  // Verify ISO BMFF 'ftyp' or 'moov' signature exists in slice
  let foundHdlr = false;
  let foundAudio = false;
  let foundVideo = false;

  // Scan for 'hdlr' FullBox: [4b size]['hdlr'][4b ver+flags][4b component_type][4b handler_subtype]
  for (let i = 4; i <= bytes.length - 16; i++) {
    if (
      bytes[i] === 0x68 && // 'h'
      bytes[i + 1] === 0x64 && // 'd'
      bytes[i + 2] === 0x6c && // 'l'
      bytes[i + 3] === 0x72 // 'r'
    ) {
      const boxSize =
        ((bytes[i - 4] << 24) | (bytes[i - 3] << 16) | (bytes[i - 2] << 8) | bytes[i - 1]) >>> 0;
      if (boxSize < 24 || boxSize > 1024) continue;

      const subOffset = i + 12; // 4 ('hdlr') + 4 (ver/flags) + 4 (pre_defined/component_type)
      if (subOffset + 4 > bytes.length) continue;

      const sub = String.fromCharCode(
        bytes[subOffset],
        bytes[subOffset + 1],
        bytes[subOffset + 2],
        bytes[subOffset + 3]
      );
      foundHdlr = true;
      if (sub === 'soun') {
        foundAudio = true;
        break;
      }
      if (sub === 'vide') {
        foundVideo = true;
      }
    }
  }

  if (foundAudio) return 'has-audio';
  if (foundHdlr && foundVideo) return 'no-audio';
  return 'unknown';
}

export function encodeWavBytes(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number
): Uint8Array {
  const numChannels = 2;
  const length = left.length;
  const bytesPerSample = 2;
  const dataByteLength = length * numChannels * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * bytesPerSample, true);
  view.setUint16(32, numChannels * bytesPerSample, true);
  view.setUint16(34, 16, true); // 16-bit
  writeString(36, 'data');
  view.setUint32(40, dataByteLength, true);

  let offset = 44;
  for (let i = 0; i < length; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i] ?? left[i]));
    view.setInt16(offset, l < 0 ? l * 0x8000 : l * 0x7fff, true);
    view.setInt16(offset + 2, r < 0 ? r * 0x8000 : r * 0x7fff, true);
    offset += 4;
  }

  return new Uint8Array(buffer);
}
