import { Download, RotateCcw } from 'lucide-react';
import type { ExportFormat } from '../types/audio';
import { formatTime } from '../utils/audioPresets';

interface ExportPanelProps {
  format: ExportFormat;
  selectedDuration: number;
  isExporting: boolean;
  progress: number;
  statusMessage: string;
  downloadUrl: string | null;
  downloadName: string;
  onSelectFormat: (fmt: ExportFormat) => void;
  onExport: () => void;
  onResetAll: () => void;
}

export function ExportPanel({
  format,
  selectedDuration,
  isExporting,
  progress,
  statusMessage,
  downloadUrl,
  downloadName,
  onSelectFormat,
  onExport,
  onResetAll,
}: ExportPanelProps) {
  return (
    <section
      role="tabpanel"
      aria-label="التصدير"
      className="rounded-2xl border border-[var(--line)] bg-[var(--pan)] p-4"
    >
      <h2 className="text-base font-bold text-[var(--ink)]">التصدير</h2>
      <p className="mt-0.5 mb-4 text-sm text-[var(--mut)]">
        يُحفظ الجزء المحدد ({formatTime(selectedDuration)}) بكل التأثيرات على جهازك
      </p>

      <div className="mb-4 grid grid-cols-3 gap-2" role="group" aria-label="صيغة الملف">
        <button
          type="button"
          aria-pressed={format === 'mp3'}
          onClick={() => onSelectFormat('mp3')}
          className={`min-h-[44px] rounded-xl border-2 px-2 text-sm font-bold transition-colors whitespace-nowrap focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2 ${
            format === 'mp3'
              ? 'border-[var(--acc)] bg-[var(--acc-soft)] text-[var(--ink)]'
              : 'border-transparent bg-[var(--pan2)] text-[var(--mut)] hover:text-[var(--ink)]'
          }`}
        >
          MP3 · 192k
        </button>
        <button
          type="button"
          aria-pressed={format === 'wav'}
          onClick={() => onSelectFormat('wav')}
          className={`min-h-[44px] rounded-xl border-2 px-2 text-sm font-bold transition-colors whitespace-nowrap focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2 ${
            format === 'wav'
              ? 'border-[var(--acc)] bg-[var(--acc-soft)] text-[var(--ink)]'
              : 'border-transparent bg-[var(--pan2)] text-[var(--mut)] hover:text-[var(--ink)]'
          }`}
        >
          WAV · خام
        </button>
        <button
          type="button"
          aria-pressed={format === 'm4a'}
          onClick={() => onSelectFormat('m4a')}
          className={`min-h-[44px] rounded-xl border-2 px-2 text-sm font-bold transition-colors whitespace-nowrap focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2 ${
            format === 'm4a'
              ? 'border-[var(--acc)] bg-[var(--acc-soft)] text-[var(--ink)]'
              : 'border-transparent bg-[var(--pan2)] text-[var(--mut)] hover:text-[var(--ink)]'
          }`}
        >
          M4A · AAC
        </button>
      </div>

      <button
        type="button"
        disabled={isExporting}
        onClick={onExport}
        className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--acc)] px-5 py-3 text-sm font-bold text-[var(--on)] transition-opacity hover:opacity-95 disabled:opacity-60 focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2 whitespace-nowrap"
      >
        <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          {isExporting
            ? 'جارٍ التجهيز...'
            : format === 'mp3'
              ? 'تجهيز وحفظ MP3'
              : format === 'm4a'
                ? 'تجهيز وحفظ M4A'
                : 'تجهيز وحفظ WAV'}
        </span>
      </button>

      {(isExporting || progress > 0) && (
        <div
          role="progressbar"
          aria-valuenow={Math.round(progress)}
          aria-valuemin={0}
          aria-valuemax={100}
          className="mt-3 h-2 overflow-hidden rounded-full bg-[var(--pan2)]"
        >
          <div
            className="h-full bg-[var(--acc)] transition-[width] duration-150"
            style={{ width: `${Math.min(100, Math.max(0, progress))}%` }}
          />
        </div>
      )}

      {statusMessage && (
        <p role="status" aria-live="polite" className="mt-3 text-sm font-medium text-[var(--mut)]">
          {statusMessage}
        </p>
      )}

      {downloadUrl && (
        <a
          href={downloadUrl}
          download={downloadName}
          className="mt-3 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--acc)] bg-[var(--acc-soft)] px-4 py-2.5 text-sm font-bold text-[var(--acc)] transition-opacity hover:opacity-90 focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2"
        >
          <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="truncate">تنزيل {downloadName}</span>
        </a>
      )}

      <button
        type="button"
        onClick={onResetAll}
        className="mt-3 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--pan2)] px-4 py-2.5 text-sm font-bold text-[var(--ink)] transition-opacity hover:opacity-90 focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2"
      >
        <RotateCcw className="h-4 w-4" aria-hidden="true" />
        <span>إعادة ضبط كل التأثيرات</span>
      </button>
    </section>
  );
}
