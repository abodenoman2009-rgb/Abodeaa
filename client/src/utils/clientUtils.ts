import type { TrimRange } from '@shared/settings';

export type TabId = 'fx' | 'tone' | 'eq' | 'echo' | 'mod' | 'out';

export const TABS: Array<{ id: TabId; label: string; title: string; subtitle: string }> = [
  { id: 'fx', label: 'تأثيرات', title: 'تأثيرات جاهزة', subtitle: '30 تأثيراً جاهزاً يُطبَّق فوراً أثناء التشغيل' },
  { id: 'tone', label: 'الصوت', title: 'الصوت والوضوح', subtitle: 'المستوى، السرعة، النغمة، الضوضاء والتلاشي' },
  { id: 'eq', label: 'الموازن', title: 'الموازن (EQ)', subtitle: 'ارفع أو اخفض كل نطاق ترددي بدقة ±12dB' },
  { id: 'echo', label: 'الصدى', title: 'الصدى والقاعة', subtitle: 'أضف عمقاً ومساحة لصوتك' },
  { id: 'mod', label: 'إبداعي', title: 'مؤثرات إبداعية', subtitle: 'تشويه، كورس، فلانجر، ترمولو، روبوت وتوازن' },
  { id: 'out', label: 'تصدير', title: 'التصدير والحفظ', subtitle: 'معالجة احترافية على الخادم وتنزيل فوري' },
];

export const EQ_BANDS = [
  { freqLabel: '60', freqHz: 60, name: 'جهير' },
  { freqLabel: '230', freqHz: 230, name: 'دافئ' },
  { freqLabel: '910', freqHz: 910, name: 'وسط' },
  { freqLabel: '3.6k', freqHz: 3600, name: 'وضوح' },
  { freqLabel: '14k', freqHz: 14000, name: 'هواء' },
];

const VIDEO_EXTS = new Set(['mp4', 'mov', 'webm', 'mkv', 'm4v', '3gp', 'avi']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'flac']);

export function detectMediaKind(file: { name: string; type?: string }): 'video' | 'audio' | 'unknown' {
  const mime = (file.type || '').toLowerCase();
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (VIDEO_EXTS.has(ext)) return 'video';
  if (AUDIO_EXTS.has(ext)) return 'audio';
  return 'unknown';
}

export function formatTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 بايت';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} ك.ب`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} م.ب`;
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

export function buildFallbackWaveformPeaks(bins = 600): number[] {
  return Array.from({ length: bins }, (_, i) => {
    const wave = Math.abs(Math.sin(i * 0.14) * 0.55 + Math.cos(i * 0.05) * 0.3);
    return Math.max(0.18, Math.min(0.95, wave));
  });
}

export function clampTrimSeconds(
  trim: TrimRange,
  handle: 'start' | 'end',
  nextSec: number,
  totalDuration: number
): TrimRange {
  const safeTotal = Math.max(0.1, totalDuration);
  const clamped = Math.max(0, Math.min(safeTotal, nextSec));
  const minGap = Math.min(0.25, safeTotal * 0.1);
  if (handle === 'start') {
    return {
      start: Math.min(clamped, Math.max(0, trim.end - minGap)),
      end: trim.end,
    };
  }
  return {
    start: trim.start,
    end: Math.max(clamped, Math.min(safeTotal, trim.start + minGap)),
  };
}
