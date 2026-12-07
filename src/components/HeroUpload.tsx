import { useRef, useState, type DragEvent, type ChangeEvent } from 'react';
import { Upload, Mic, Square, Music2, Video } from 'lucide-react';
import { formatTime } from '../utils/audioPresets';

interface HeroUploadProps {
  isRecording: boolean;
  recordingSeconds: number;
  statusMessage: string;
  extractProgress: number | null;
  isBusy: boolean;
  onSelectFile: (file: File) => void;
  onToggleRecord: () => void;
  onLoadDemo: () => void;
}

export function HeroUpload({
  isRecording,
  recordingSeconds,
  statusMessage,
  extractProgress,
  isBusy,
  onSelectFile,
  onToggleRecord,
  onLoadDemo,
}: HeroUploadProps) {
  const [isDragging, setIsDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);

  const handleDragOver = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onSelectFile(file);
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onSelectFile(file);
    e.target.value = '';
  };

  return (
    <section
      aria-label="إدخال الملف الصوتي"
      onDragOver={handleDragOver}
      onDragEnter={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`mx-auto mt-6 max-w-2xl rounded-2xl border bg-[var(--pan)] px-6 py-10 text-center transition-colors sm:px-10 sm:py-12 ${
        isDragging ? 'border-[var(--acc)] bg-[var(--acc-soft)]' : 'border-[var(--line)]'
      }`}
    >
      <div className="mx-auto grid h-20 w-20 place-items-center rounded-full bg-[var(--pan2)]">
        <Upload className="h-9 w-9 text-[var(--acc)]" aria-hidden="true" />
      </div>

      <h1 className="mt-5 text-2xl font-extrabold text-[var(--ink)] sm:text-3xl [text-wrap:balance]">
        عدّل صوتك باحتراف
      </h1>
      <p className="mx-auto mt-2 max-w-md text-base text-[var(--mut)]">
        اسحب ملفاً صوتياً أو فيديو هنا أو اختره من جهازك. المعالجة تتم بالكامل على جهازك ولا يُرفع شيء.
      </p>

      <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
        <button
          type="button"
          disabled={isBusy || isRecording}
          onClick={() => inputRef.current?.click()}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[var(--acc)] px-6 py-2.5 text-sm font-bold text-[var(--on)] transition-opacity hover:opacity-95 disabled:opacity-50 focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2 whitespace-nowrap"
        >
          <Upload className="h-4 w-4" aria-hidden="true" />
          <span>اختيار ملف</span>
        </button>

        <button
          type="button"
          disabled={isBusy || isRecording}
          onClick={() => videoInputRef.current?.click()}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[var(--pan2)] px-5 py-2.5 text-sm font-bold text-[var(--ink)] transition-opacity hover:opacity-90 disabled:opacity-50 focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2 whitespace-nowrap"
        >
          <Video className="h-4 w-4 text-[var(--acc)]" aria-hidden="true" />
          <span>استيراد فيديو</span>
        </button>

        <button
          type="button"
          disabled={isBusy}
          onClick={onToggleRecord}
          className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-bold transition-colors disabled:opacity-50 focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2 whitespace-nowrap ${
            isRecording
              ? 'bg-[var(--acc2)] text-[#14171f]'
              : 'bg-[var(--pan2)] text-[var(--ink)] hover:opacity-90'
          }`}
        >
          {isRecording ? (
            <>
              <Square className="h-4 w-4 fill-current" aria-hidden="true" />
              <span>إنهاء التسجيل ({formatTime(recordingSeconds)})</span>
            </>
          ) : (
            <>
              <Mic className="h-4 w-4" aria-hidden="true" />
              <span>تسجيل بالميكروفون</span>
            </>
          )}
        </button>

        <button
          type="button"
          disabled={isBusy || isRecording}
          onClick={onLoadDemo}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[var(--line)] bg-transparent px-5 py-2.5 text-sm font-bold text-[var(--ink)] transition-colors hover:bg-[var(--pan2)] disabled:opacity-50 focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2 whitespace-nowrap"
        >
          <Music2 className="h-4 w-4 text-[var(--acc)]" aria-hidden="true" />
          <span>تجربة مقطع جاهز</span>
        </button>
      </div>

      {extractProgress !== null && (
        <div className="mx-auto mt-5 max-w-md">
          <div
            role="progressbar"
            aria-label="تقدم استخراج الصوت من الفيديو"
            aria-valuenow={Math.round(extractProgress)}
            aria-valuemin={0}
            aria-valuemax={100}
            className="h-2 overflow-hidden rounded-full bg-[var(--pan2)]"
          >
            <div
              className="h-full bg-[var(--acc)] transition-[width] duration-150"
              style={{ width: `${Math.min(100, Math.max(0, extractProgress))}%` }}
            />
          </div>
          <div className="font-mono-num mt-1.5 text-xs font-bold text-[var(--acc)]">
            {Math.round(extractProgress)}%
          </div>
        </div>
      )}

      {statusMessage && (
        <p role="status" aria-live="polite" className="mt-4 text-sm font-medium text-[var(--mut)]">
          {statusMessage}
        </p>
      )}

      <input
        ref={inputRef}
        type="file"
        accept="audio/*,video/*"
        onChange={handleFileChange}
        className="hidden"
        aria-label="اختيار ملف صوتي أو فيديو من الجهاز"
      />

      <input
        ref={videoInputRef}
        type="file"
        accept="video/*,.mp4,.mov,.m4v,.webm,.mkv,.3gp,.avi"
        onChange={handleFileChange}
        className="hidden"
        aria-label="استيراد فيديو من مكتبة الصور"
      />
    </section>
  );
}
