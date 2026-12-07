import { CheckCircle2, Download, Loader2, RotateCcw, Trash2 } from 'lucide-react';
import type { ExportFormat, Mp3Bitrate } from '@shared/settings';
import type { JobStatusResponse } from '../utils/apiClient';
import { formatBytes, formatTime } from '../utils/clientUtils';

interface ExportPanelProps {
  mediaType: 'audio' | 'video';
  format: ExportFormat;
  mp3Bitrate: Mp3Bitrate;
  selectedDuration: number;
  maxDurationSeconds: number;
  isExporting: boolean;
  progress: number;
  statusMessage: string;
  errorMessage: string;
  completedJob: JobStatusResponse | null;
  onSelectFormat: (fmt: ExportFormat) => void;
  onSelectBitrate: (br: Mp3Bitrate) => void;
  onExport: () => void;
  onDownloaded: (jobId: string) => void;
  onDeleteServerFile: (jobId: string) => void;
  onResetAll: () => void;
}

export function ExportPanel({
  mediaType,
  format,
  mp3Bitrate,
  selectedDuration,
  maxDurationSeconds,
  isExporting,
  progress,
  statusMessage,
  errorMessage,
  completedJob,
  onSelectFormat,
  onSelectBitrate,
  onExport,
  onDownloaded,
  onDeleteServerFile,
  onResetAll,
}: ExportPanelProps) {
  const exceedsLimit = selectedDuration > maxDurationSeconds + 0.25;
  const previewUrl = completedJob
    ? `/api/jobs/${encodeURIComponent(completedJob.jobId)}/download?preview=1`
    : null;
  const downloadUrl = completedJob
    ? `/api/jobs/${encodeURIComponent(completedJob.jobId)}/download`
    : null;

  return (
    <section
      role="tabpanel"
      aria-label="التصدير والحفظ"
      className="rounded-2xl border border-[var(--line)] bg-[var(--pan)] p-4"
    >
      <h2 className="text-base font-bold text-[var(--ink)]">التصدير والحفظ</h2>
      <p className="mt-0.5 mb-4 text-sm text-[var(--mut)]">
        سيُرفع الملف الأصلي مع الإعدادات ويُعالج الجزء المحدد ({formatTime(selectedDuration)}) على الخادم بأعلى جودة.
      </p>

      <div
        className={`mb-3 grid gap-2 ${mediaType === 'video' ? 'grid-cols-3' : 'grid-cols-2'}`}
        role="group"
        aria-label="صيغة التصدير"
      >
        {mediaType === 'video' && (
          <button
            type="button"
            aria-pressed={format === 'mp4'}
            onClick={() => onSelectFormat('mp4')}
            className={`min-h-[44px] rounded-xl border-2 px-2 text-xs font-bold transition-colors whitespace-nowrap focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2 sm:text-sm ${
              format === 'mp4'
                ? 'border-[var(--acc)] bg-[var(--acc-soft)] text-[var(--ink)]'
                : 'border-transparent bg-[var(--pan2)] text-[var(--mut)] hover:text-[var(--ink)]'
            }`}
          >
            MP4 · فيديو
          </button>
        )}

        <button
          type="button"
          aria-pressed={format === 'mp3'}
          onClick={() => onSelectFormat('mp3')}
          className={`min-h-[44px] rounded-xl border-2 px-2 text-xs font-bold transition-colors whitespace-nowrap focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2 sm:text-sm ${
            format === 'mp3'
              ? 'border-[var(--acc)] bg-[var(--acc-soft)] text-[var(--ink)]'
              : 'border-transparent bg-[var(--pan2)] text-[var(--mut)] hover:text-[var(--ink)]'
          }`}
        >
          MP3 · صوت
        </button>

        <button
          type="button"
          aria-pressed={format === 'wav'}
          onClick={() => onSelectFormat('wav')}
          className={`min-h-[44px] rounded-xl border-2 px-2 text-xs font-bold transition-colors whitespace-nowrap focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2 sm:text-sm ${
            format === 'wav'
              ? 'border-[var(--acc)] bg-[var(--acc-soft)] text-[var(--ink)]'
              : 'border-transparent bg-[var(--pan2)] text-[var(--mut)] hover:text-[var(--ink)]'
          }`}
        >
          WAV · خام
        </button>
      </div>

      {format === 'mp3' && (
        <div className="mb-4 grid grid-cols-2 gap-2" role="group" aria-label="جودة MP3">
          <button
            type="button"
            aria-pressed={mp3Bitrate === 192}
            onClick={() => onSelectBitrate(192)}
            className={`min-h-[44px] rounded-xl border px-3 text-xs font-bold transition-colors ${
              mp3Bitrate === 192
                ? 'border-[var(--acc)] bg-[var(--acc-soft)] text-[var(--ink)]'
                : 'border-[var(--line)] bg-[var(--pan2)] text-[var(--mut)]'
            }`}
          >
            جودة متوازنة · 192k
          </button>
          <button
            type="button"
            aria-pressed={mp3Bitrate === 320}
            onClick={() => onSelectBitrate(320)}
            className={`min-h-[44px] rounded-xl border px-3 text-xs font-bold transition-colors ${
              mp3Bitrate === 320
                ? 'border-[var(--acc)] bg-[var(--acc-soft)] text-[var(--ink)]'
                : 'border-[var(--line)] bg-[var(--pan2)] text-[var(--mut)]'
            }`}
          >
            جودة فائقة · 320k
          </button>
        </div>
      )}

      {format === 'mp4' && (
        <p className="mb-4 rounded-xl bg-[var(--pan2)] px-3 py-2 text-xs text-[var(--mut)]">
          يُحافظ على جودة الفيديو الأصلية دون إعادة ضغط (نسخ مباشر)، مع استبدال الصوت بـ AAC 192k ومزامنة دقيقة.
        </p>
      )}

      {exceedsLimit && (
        <div
          role="alert"
          className="mb-3 rounded-xl border border-[var(--acc2)]/40 bg-[var(--acc2)]/10 px-3 py-2 text-xs font-bold text-[var(--ink)]"
        >
          المقطع المحدد يتجاوز {maxDurationSeconds} ثانية. قلّل المدة بمقبضي القص على الموجة قبل بدء التصدير.
        </div>
      )}

      <button
        type="button"
        disabled={isExporting || exceedsLimit}
        onClick={onExport}
        className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--acc)] px-5 py-3 text-sm font-bold text-[var(--on)] transition-opacity hover:opacity-95 disabled:opacity-55 focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2 whitespace-nowrap"
      >
        {isExporting ? (
          <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
        ) : (
          <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
        )}
        <span>
          {isExporting
            ? 'جارٍ المعالجة على الخادم...'
            : `معالجة وتصدير ${format.toUpperCase()}`}
        </span>
      </button>

      {(isExporting || progress > 0) && (
        <div className="mt-3">
          <div
            role="progressbar"
            aria-label="نسبة تقدم المعالجة"
            aria-valuenow={Math.round(progress)}
            aria-valuemin={0}
            aria-valuemax={100}
            className="h-2.5 overflow-hidden rounded-full bg-[var(--pan2)]"
          >
            <div
              className="h-full bg-[var(--acc)] transition-[width] duration-200"
              style={{ width: `${Math.min(100, Math.max(0, progress))}%` }}
            />
          </div>
          <div className="mt-1 flex items-center justify-between text-xs">
            <span className="text-[var(--mut)]">{statusMessage}</span>
            <span className="font-mono-num font-bold text-[var(--acc)]">{Math.round(progress)}%</span>
          </div>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="mt-3 rounded-xl border border-[var(--danger)]/30 bg-[var(--danger-soft)] px-3.5 py-2.5 text-xs font-bold text-[var(--danger)]"
        >
          {errorMessage}
        </div>
      )}

      {completedJob && previewUrl && downloadUrl && (
        <div className="mt-4 rounded-xl border border-[var(--acc)]/40 bg-[var(--acc-soft)] p-3.5">
          <div className="flex items-center justify-between gap-2 text-xs font-bold text-[var(--ink)]">
            <span className="flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4 text-[var(--acc)]" aria-hidden="true" />
              <span>تمت المعالجة بنجاح</span>
            </span>
            {completedJob.outputSize && (
              <span className="font-mono-num text-[var(--mut)]">
                {formatBytes(completedJob.outputSize)}
              </span>
            )}
          </div>

          <div className="mt-3">
            {completedJob.outputFormat === 'mp4' ? (
              <video
                src={previewUrl}
                controls
                playsInline
                className="max-h-[220px] w-full rounded-lg bg-black"
                aria-label="معاينة الفيديو المعالج"
              />
            ) : (
              <audio
                src={previewUrl}
                controls
                className="w-full"
                aria-label="معاينة الصوت المعالج"
              />
            )}
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            <a
              href={downloadUrl}
              download={completedJob.downloadName}
              onClick={() => onDownloaded(completedJob.jobId)}
              className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--acc)] px-4 py-2 text-sm font-bold text-[var(--on)] transition-opacity hover:opacity-95"
            >
              <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="truncate">تنزيل {completedJob.downloadName}</span>
            </a>

            <button
              type="button"
              onClick={() => onDeleteServerFile(completedJob.jobId)}
              aria-label="حذف الملف من الخادم الآن"
              title="حذف الملف من الخادم"
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--pan)] border border-[var(--line)] px-3 text-xs font-bold text-[var(--mut)] hover:text-[var(--danger)]"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              <span>حذف</span>
            </button>
          </div>
          <p className="mt-2 text-[11px] text-[var(--mut)]">
            تُحذف الملفات تلقائياً من الخادم بعد التنزيل أو خلال 30 دقيقة كحد أقصى.
          </p>
        </div>
      )}

      <button
        type="button"
        onClick={onResetAll}
        className="mt-4 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--pan2)] px-4 py-2.5 text-sm font-bold text-[var(--ink)] transition-opacity hover:opacity-90 focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2"
      >
        <RotateCcw className="h-4 w-4" aria-hidden="true" />
        <span>إعادة ضبط كل التأثيرات</span>
      </button>
    </section>
  );
}
