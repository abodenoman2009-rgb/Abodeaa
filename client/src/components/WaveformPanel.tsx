import { useEffect, useRef, type PointerEvent, type RefObject } from 'react';
import {
  AlertTriangle,
  Eye,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  RotateCw,
} from 'lucide-react';
import type { TrimRange } from '@shared/settings';
import { clampTrimSeconds, formatTime } from '../utils/clientUtils';

interface WaveformPanelProps {
  mediaType: 'audio' | 'video';
  mediaUrl: string | null;
  videoRef: RefObject<HTMLVideoElement | null>;
  fileName: string;
  peaks: number[];
  duration: number;
  maxDurationSeconds: number;
  currentTime: number;
  trim: TrimRange;
  isPlaying: boolean;
  isLooping: boolean;
  isComparingOriginal: boolean;
  activePreset: string;
  noticeMessage?: string;
  analyser: AnalyserNode | null;
  getPlaybackPosition: () => number;
  onTogglePlay: () => void;
  onSeek: (timeSeconds: number) => void;
  onTrimChange: (nextTrim: TrimRange, commit: boolean) => void;
  onSetFirstWindowTrim: () => void;
  onToggleLoop: () => void;
  onSetComparing: (comparing: boolean) => void;
  onVideoLoadedMetadata: () => void;
  onVideoEnded: () => void;
}

export function WaveformPanel({
  mediaType,
  mediaUrl,
  videoRef,
  fileName,
  peaks,
  duration,
  maxDurationSeconds,
  currentTime,
  trim,
  isPlaying,
  isLooping,
  isComparingOriginal,
  activePreset,
  noticeMessage,
  analyser,
  getPlaybackPosition,
  onTogglePlay,
  onSeek,
  onTrimChange,
  onSetFirstWindowTrim,
  onToggleLoop,
  onSetComparing,
  onVideoLoadedMetadata,
  onVideoEnded,
}: WaveformPanelProps) {
  const waveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const specCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragModeRef = useRef<'start' | 'end' | 'playhead' | null>(null);
  const curSpanRef = useRef<HTMLSpanElement | null>(null);

  const trimRef = useRef(trim);
  const peaksRef = useRef(peaks);
  const durationRef = useRef(duration);
  const isPlayingRef = useRef(isPlaying);
  const analyserRef = useRef(analyser);

  trimRef.current = trim;
  peaksRef.current = peaks;
  durationRef.current = duration;
  isPlayingRef.current = isPlaying;
  analyserRef.current = analyser;

  useEffect(() => {
    let rafId = 0;

    const getCssVar = (name: string) =>
      getComputedStyle(document.documentElement).getPropertyValue(name).trim();

    const prepCanvas = (canvas: HTMLCanvasElement) => {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (w === 0 || h === 0) return null;
      const dpr = window.devicePixelRatio || 1;
      const targetW = Math.round(w * dpr);
      const targetH = Math.round(h * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      return { ctx, w, h };
    };

    const renderFrame = () => {
      const dur = durationRef.current;
      const pos = getPlaybackPosition();
      const { start, end } = trimRef.current;
      const startFrac = dur > 0 ? start / dur : 0;
      const endFrac = dur > 0 ? end / dur : 1;

      if (curSpanRef.current) {
        curSpanRef.current.textContent = formatTime(pos);
      }

      const waveCanvas = waveCanvasRef.current;
      if (waveCanvas && dur > 0) {
        const res = prepCanvas(waveCanvas);
        if (res) {
          const { ctx, w, h } = res;
          const pks = peaksRef.current;
          const n = pks.length;
          const wsel = getCssVar('--wsel') || '#0fb58a';
          const wave = getCssVar('--wave') || '#7b8397';
          const acc2 = getCssVar('--acc2') || '#f0953a';
          const ink = getCssVar('--ink') || '#14171f';

          ctx.fillStyle = wsel;
          ctx.globalAlpha = 0.09;
          ctx.fillRect(startFrac * w, 0, Math.max(0, endFrac - startFrac) * w, h);
          ctx.globalAlpha = 1;

          for (let i = 2; i < w; i += 3) {
            const f = i / w;
            const p = pks[Math.floor(f * n)] ?? 0;
            const bh = Math.max(3, p * h * 0.8);
            ctx.fillStyle = f >= startFrac && f <= endFrac ? wsel : wave;
            ctx.fillRect(i, (h - bh) / 2, 2, bh);
          }

          ctx.fillStyle = acc2;
          [startFrac * w, endFrac * w].forEach((px) => {
            const clampedX = Math.max(8, Math.min(w - 8, px));
            ctx.fillRect(clampedX - 1.5, 0, 3, h);
            ctx.beginPath();
            if (typeof ctx.roundRect === 'function') {
              ctx.roundRect(clampedX - 8, h / 2 - 14, 16, 28, 6);
            } else {
              ctx.rect(clampedX - 8, h / 2 - 14, 16, 28);
            }
            ctx.fill();
          });

          const pp = Math.max(0, Math.min(w, (pos / dur) * w));
          ctx.fillStyle = ink;
          ctx.fillRect(pp - 1, 0, 2, h);
        }
      }

      const specCanvas = specCanvasRef.current;
      if (specCanvas) {
        const res = prepCanvas(specCanvas);
        if (res) {
          const { ctx, w, h } = res;
          const an = analyserRef.current;
          const bw = w / 32;
          if (an && isPlayingRef.current) {
            const data = new Uint8Array(an.frequencyBinCount);
            an.getByteFrequencyData(data);
            ctx.fillStyle = getCssVar('--acc') || '#0fb58a';
            ctx.globalAlpha = 0.85;
            for (let i = 0; i < 32; i++) {
              const v = (data[i] / 255) * h;
              ctx.fillRect(i * bw + 1, h - v, Math.max(2, bw - 3), Math.max(2, v));
            }
            ctx.globalAlpha = 1;
          } else {
            ctx.fillStyle = getCssVar('--line') || '#dfe2ea';
            for (let i = 0; i < 32; i++) {
              ctx.fillRect(i * bw + 1, h - 2, Math.max(2, bw - 3), 2);
            }
          }
        }
      }

      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, [getPlaybackPosition]);

  const getFraction = (e: PointerEvent<HTMLCanvasElement>): number => {
    const canvas = waveCanvasRef.current;
    if (!canvas) return 0;
    const rect = canvas.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  };

  const handlePointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    const canvas = waveCanvasRef.current;
    if (!canvas || duration <= 0) return;
    canvas.setPointerCapture(e.pointerId);
    const f = getFraction(e);
    const pxWidth = canvas.clientWidth;
    const startFrac = trim.start / duration;
    const endFrac = trim.end / duration;

    const nearStart = Math.abs(f - startFrac) * pxWidth < 24;
    const nearEnd = Math.abs(f - endFrac) * pxWidth < 24;

    if (nearStart && Math.abs(f - startFrac) <= Math.abs(f - endFrac)) {
      dragModeRef.current = 'start';
    } else if (nearEnd) {
      dragModeRef.current = 'end';
    } else {
      dragModeRef.current = 'playhead';
      onSeek(f * duration);
    }
  };

  const handlePointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!dragModeRef.current || duration <= 0) return;
    const sec = getFraction(e) * duration;
    if (dragModeRef.current === 'start') {
      onTrimChange(clampTrimSeconds(trim, 'start', sec, duration), false);
    } else if (dragModeRef.current === 'end') {
      onTrimChange(clampTrimSeconds(trim, 'end', sec, duration), false);
    } else {
      onSeek(sec);
    }
  };

  const handlePointerUp = () => {
    if (dragModeRef.current === 'start' || dragModeRef.current === 'end') {
      onTrimChange(trim, true);
    }
    dragModeRef.current = null;
  };

  const selectedSpan = Math.max(0, trim.end - trim.start);
  const exceedsMaxExport = selectedSpan > maxDurationSeconds + 0.25;
  const fileExceedsLimit = duration > maxDurationSeconds + 0.25;

  return (
    <section className="rounded-2xl border border-[var(--line)] bg-[var(--pan)] p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-base font-bold text-[var(--ink)]">{fileName}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[var(--mut)]">
            <span>
              التأثير:{' '}
              <strong className="text-[var(--ink)]">
                {isComparingOriginal ? 'الصوت الأصلي (مقارنة)' : activePreset}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-num">المدة الكاملة {formatTime(duration)}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-num text-[var(--acc)] font-bold">
              المحدد {formatTime(selectedSpan)}
            </span>
          </div>
          {noticeMessage && (
            <p role="status" aria-live="polite" className="mt-1.5 text-xs font-bold text-[var(--acc)]">
              {noticeMessage}
            </p>
          )}
        </div>
      </div>

      {fileExceedsLimit && (
        <div
          role="status"
          className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--acc2)]/40 bg-[var(--acc2)]/10 px-3 py-2.5 text-xs text-[var(--ink)]"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--acc2)]" aria-hidden="true" />
            <span>
              مدة الملف ({formatTime(duration)}) تتجاوز الحد الأقصى للتصدير ({maxDurationSeconds} ثانية). حرّك مقبضي القص لتحديد جزء لا يتجاوز {maxDurationSeconds} ثانية ليقوم الخادم بقصه وتصديره بدقة.
            </span>
          </div>
          {exceedsMaxExport && (
            <button
              type="button"
              onClick={onSetFirstWindowTrim}
              className="min-h-[36px] shrink-0 rounded-lg bg-[var(--acc2)] px-3 text-xs font-bold text-[#14171f]"
            >
              تحديد أول {maxDurationSeconds} ثانية
            </button>
          )}
        </div>
      )}

      {mediaType === 'video' && mediaUrl && (
        <div className="mt-3 overflow-hidden rounded-xl border border-[var(--line)] bg-black">
          <video
            ref={videoRef}
            src={mediaUrl}
            playsInline
            preload="metadata"
            onLoadedMetadata={onVideoLoadedMetadata}
            onEnded={onVideoEnded}
            onClick={onTogglePlay}
            className="mx-auto max-h-[240px] w-full cursor-pointer object-contain"
            aria-label="مشغل معاينة الفيديو بالمؤثرات"
          />
        </div>
      )}

      <canvas
        ref={waveCanvasRef}
        data-testid="waveform-canvas"
        aria-label="موجة الصوت. اسحب المقبضين للقص واضغط للانتقال"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="mt-3 block h-[116px] w-full cursor-pointer touch-none rounded-xl bg-[var(--pan2)]"
      />

      <div
        dir="ltr"
        className="font-mono-num mt-2 flex items-center justify-between text-xs text-[var(--mut)]"
      >
        <span ref={curSpanRef}>{formatTime(currentTime)}</span>
        <span className="text-[var(--acc)] font-semibold">
          {formatTime(trim.start)} — {formatTime(trim.end)}
        </span>
        <span>{formatTime(duration)}</span>
      </div>

      <canvas
        ref={specCanvasRef}
        data-testid="spectrum-canvas"
        aria-hidden="true"
        className="mt-2.5 block h-9 w-full"
      />

      <div className="mt-3 flex flex-wrap items-center justify-center gap-2.5">
        <button
          type="button"
          onClick={() => onSeek(getPlaybackPosition() - 5)}
          aria-label="تأخير 5 ثوانٍ"
          className="grid min-h-[44px] min-w-[44px] h-11 w-11 place-items-center rounded-full bg-[var(--pan2)] text-[var(--ink)] transition-transform active:scale-95 focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2"
        >
          <RotateCcw className="h-5 w-5" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={onTogglePlay}
          aria-label={isPlaying ? 'إيقاف مؤقت' : 'تشغيل'}
          className="grid h-14 w-14 place-items-center rounded-full bg-[var(--acc)] text-[var(--on)] transition-transform hover:opacity-95 active:scale-95 focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2"
        >
          {isPlaying ? (
            <Pause className="h-6 w-6 fill-current" aria-hidden="true" />
          ) : (
            <Play className="h-6 w-6 fill-current translate-x-0.5" aria-hidden="true" />
          )}
        </button>

        <button
          type="button"
          onClick={() => onSeek(getPlaybackPosition() + 5)}
          aria-label="تقديم 5 ثوانٍ"
          className="grid min-h-[44px] min-w-[44px] h-11 w-11 place-items-center rounded-full bg-[var(--pan2)] text-[var(--ink)] transition-transform active:scale-95 focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2"
        >
          <RotateCw className="h-5 w-5" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={onToggleLoop}
          aria-pressed={isLooping}
          aria-label={isLooping ? 'إيقاف التكرار' : 'تفعيل التكرار'}
          className={`grid min-h-[44px] min-w-[44px] h-11 w-11 place-items-center rounded-full transition-colors focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2 ${
            isLooping
              ? 'bg-[var(--acc-soft)] text-[var(--acc)] ring-2 ring-[var(--acc)]'
              : 'bg-[var(--pan2)] text-[var(--mut)] hover:text-[var(--ink)]'
          }`}
        >
          <Repeat className="h-4 w-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          aria-pressed={isComparingOriginal}
          aria-label="مقارنة بين الصوت الأصلي والمعالج بضغطة مستمرة"
          onPointerDown={() => onSetComparing(true)}
          onPointerUp={() => onSetComparing(false)}
          onPointerLeave={() => onSetComparing(false)}
          onPointerCancel={() => onSetComparing(false)}
          onKeyDown={(e) => {
            if (e.key === ' ' || e.key === 'Enter') {
              e.preventDefault();
              onSetComparing(true);
            }
          }}
          onKeyUp={() => onSetComparing(false)}
          className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-4 text-xs font-bold transition-colors select-none focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2 ${
            isComparingOriginal
              ? 'bg-[var(--acc2)] text-[#14171f]'
              : 'bg-[var(--pan2)] text-[var(--ink)] hover:opacity-90'
          }`}
        >
          <Eye className="h-4 w-4" aria-hidden="true" />
          <span>{isComparingOriginal ? 'الأصلي الآن' : 'مقارنة'}</span>
        </button>
      </div>
    </section>
  );
}
