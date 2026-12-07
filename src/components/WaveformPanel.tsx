import { useEffect, useRef, type PointerEvent } from 'react';
import { Play, Pause, RotateCcw, RotateCw, Repeat } from 'lucide-react';
import type { TrimRange } from '../types/audio';
import { clampSelection, formatTime } from '../utils/audioPresets';

interface WaveformPanelProps {
  fileName: string;
  peaks: number[];
  duration: number;
  currentTime: number;
  trim: TrimRange;
  isPlaying: boolean;
  isLooping: boolean;
  activePreset: string;
  noticeMessage?: string;
  analyser: AnalyserNode | null;
  getPlaybackPosition: () => number;
  onTogglePlay: () => void;
  onSeek: (timeSeconds: number) => void;
  onTrimChange: (nextTrim: TrimRange, commit: boolean) => void;
  onResetTrim: () => void;
  onToggleLoop: () => void;
}

export function WaveformPanel({
  fileName,
  peaks,
  duration,
  currentTime,
  trim,
  isPlaying,
  isLooping,
  activePreset,
  noticeMessage,
  analyser,
  getPlaybackPosition,
  onTogglePlay,
  onSeek,
  onTrimChange,
  onResetTrim,
  onToggleLoop,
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

          // Selection background highlight
          ctx.fillStyle = wsel;
          ctx.globalAlpha = 0.08;
          ctx.fillRect(start * w, 0, Math.max(0, end - start) * w, h);
          ctx.globalAlpha = 1;

          for (let i = 2; i < w; i += 3) {
            const f = i / w;
            const p = pks[Math.floor(f * n)] ?? 0;
            const bh = Math.max(3, p * h * 0.8);
            ctx.fillStyle = f >= start && f <= end ? wsel : wave;
            ctx.fillRect(i, (h - bh) / 2, 2, bh);
          }

          // Trim handles
          ctx.fillStyle = acc2;
          [start * w, end * w].forEach((px) => {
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

          // Playhead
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

    const nearStart = Math.abs(f - trim.start) * pxWidth < 22;
    const nearEnd = Math.abs(f - trim.end) * pxWidth < 22;

    if (nearStart && Math.abs(f - trim.start) <= Math.abs(f - trim.end)) {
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
    const f = getFraction(e);
    if (dragModeRef.current === 'start') {
      onTrimChange(clampSelection(trim, 'start', f), false);
    } else if (dragModeRef.current === 'end') {
      onTrimChange(clampSelection(trim, 'end', f), false);
    } else {
      onSeek(f * duration);
    }
  };

  const handlePointerUp = () => {
    if (dragModeRef.current === 'start' || dragModeRef.current === 'end') {
      onTrimChange(trim, true);
    }
    dragModeRef.current = null;
  };

  const isTrimmed = trim.start > 0.005 || trim.end < 0.995;
  const selectedSpan = (trim.end - trim.start) * duration;

  return (
    <section className="rounded-2xl border border-[var(--line)] bg-[var(--pan)] p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate text-base font-bold text-[var(--ink)]">{fileName}</div>
          <div className="mt-0.5 flex items-center gap-2 text-xs text-[var(--mut)]">
            <span>التأثير: {activePreset}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-num">المدة {formatTime(duration)}</span>
          </div>
          {noticeMessage && (
            <p role="status" aria-live="polite" className="mt-1 text-xs font-bold text-[var(--acc)]">
              {noticeMessage}
            </p>
          )}
        </div>

        {isTrimmed && (
          <button
            type="button"
            onClick={onResetTrim}
            className="min-h-[36px] rounded-lg bg-[var(--pan2)] px-3 text-xs font-bold text-[var(--ink)] hover:opacity-90 focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2 whitespace-nowrap shrink-0"
          >
            إلغاء القص
          </button>
        )}
      </div>

      <canvas
        ref={waveCanvasRef}
        data-testid="waveform-canvas"
        aria-label="موجة الصوت. اسحب المقبضين للقص واضغط للانتقال"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="mt-3 block h-[124px] w-full cursor-pointer touch-none rounded-xl bg-[var(--pan2)]"
      />

      <div
        dir="ltr"
        className="font-mono-num mt-2 flex items-center justify-between text-xs text-[var(--mut)]"
      >
        <span ref={curSpanRef}>{formatTime(currentTime)}</span>
        <span dir="rtl" className="text-[var(--acc)] font-semibold">
          {isTrimmed ? `المحدد ${formatTime(selectedSpan)}` : ''}
        </span>
        <span>{formatTime(duration)}</span>
      </div>

      <canvas
        ref={specCanvasRef}
        data-testid="spectrum-canvas"
        aria-hidden="true"
        className="mt-2.5 block h-9 w-full"
      />

      <div className="mt-3 flex items-center justify-center gap-3">
        <button
          type="button"
          onClick={() => onSeek(getPlaybackPosition() - 5)}
          aria-label="رجوع 5 ثوانٍ"
          className="grid h-12 w-12 place-items-center rounded-full bg-[var(--pan2)] text-[var(--ink)] transition-transform active:scale-95 focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2"
        >
          <RotateCcw className="h-5 w-5" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={onTogglePlay}
          aria-label={isPlaying ? 'إيقاف مؤقت' : 'تشغيل'}
          className="grid h-16 w-16 place-items-center rounded-full bg-[var(--acc)] text-[var(--on)] transition-transform hover:opacity-95 active:scale-95 focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2"
        >
          {isPlaying ? (
            <Pause className="h-7 w-7 fill-current" aria-hidden="true" />
          ) : (
            <Play className="h-7 w-7 fill-current translate-x-0.5" aria-hidden="true" />
          )}
        </button>

        <button
          type="button"
          onClick={() => onSeek(getPlaybackPosition() + 5)}
          aria-label="تقديم 5 ثوانٍ"
          className="grid h-12 w-12 place-items-center rounded-full bg-[var(--pan2)] text-[var(--ink)] transition-transform active:scale-95 focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2"
        >
          <RotateCw className="h-5 w-5" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={onToggleLoop}
          aria-pressed={isLooping}
          aria-label={isLooping ? 'إيقاف التكرار التلقائي' : 'تفعيل التكرار التلقائي'}
          className={`grid h-12 w-12 place-items-center rounded-full transition-colors focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2 ${
            isLooping
              ? 'bg-[var(--acc-soft)] text-[var(--acc)] ring-2 ring-[var(--acc)]'
              : 'bg-[var(--pan2)] text-[var(--mut)] hover:text-[var(--ink)]'
          }`}
        >
          <Repeat className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}
