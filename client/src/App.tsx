import { useCallback, useEffect, useRef, useState } from 'react';
import presetsData from '@shared/presets.json';
import {
  DEFAULT_EFFECT_SETTINGS,
  applyPresetPatch,
  cloneEffectSettings,
  type EffectSettings,
  type ExportFormat,
  type Mp3Bitrate,
  type PresetItem,
  type TrimRange,
} from '@shared/settings';
import {
  deleteJobOnServer,
  fetchJobStatus,
  fetchServerHealth,
  uploadJobWithProgress,
  type JobStatusResponse,
  type ServerLimits,
} from './utils/apiClient';
import {
  audioBufferToWavBlob,
  createAudioGraph,
  createDemoAudioBuffer,
  scheduleFades,
  type AudioGraphHandle,
} from './utils/audioEngine';
import {
  buildFallbackWaveformPeaks,
  computeWaveformPeaks,
  detectMediaKind,
  type TabId,
} from './utils/clientUtils';
import { Header } from './components/Header';
import { HeroUpload } from './components/HeroUpload';
import { WaveformPanel } from './components/WaveformPanel';
import { DesktopTabRail, MobileBottomNav } from './components/BottomNav';
import { PresetsPanel } from './components/PresetsPanel';
import { CreativePanel, EchoPanel, EqPanel, TonePanel } from './components/EffectPanels';
import { ExportPanel } from './components/ExportPanel';

const PRESETS = presetsData as PresetItem[];
const DEFAULT_LIMITS: ServerLimits = {
  maxDurationSeconds: 60,
  maxFileMb: 100,
  maxConcurrentJobs: 2,
  jobTimeoutSeconds: 120,
  jobRetentionMinutes: 30,
};

function readSavedTheme(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const saved = window.localStorage.getItem('sada-theme');
    if (saved === 'dark') return true;
    if (saved === 'light') return false;
  } catch {
    // Ignore storage errors inside restricted iframes
  }
  try {
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  } catch {
    return false;
  }
}

export default function App() {
  const [isDark, setIsDark] = useState<boolean>(readSavedTheme);
  const [limits, setLimits] = useState<ServerLimits>(DEFAULT_LIMITS);

  // Loaded media state
  const [hasMedia, setHasMedia] = useState(false);
  const [mediaType, setMediaType] = useState<'audio' | 'video'>('audio');
  const [mediaFile, setMediaFile] = useState<File | Blob | null>(null);
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string>('');
  const [duration, setDuration] = useState<number>(0);
  const [peaks, setPeaks] = useState<number[]>([]);
  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);

  // Settings + Undo/Redo history
  const [settings, setSettings] = useState<EffectSettings>(() =>
    cloneEffectSettings(DEFAULT_EFFECT_SETTINGS)
  );
  const [history, setHistory] = useState<EffectSettings[]>(() => [
    cloneEffectSettings(DEFAULT_EFFECT_SETTINGS),
  ]);
  const [historyIndex, setHistoryIndex] = useState<number>(0);
  const [activePreset, setActivePreset] = useState<string>('الأصلي');
  const [customPreset, setCustomPreset] = useState<PresetItem | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>('fx');

  // Playback state
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLooping, setIsLooping] = useState(false);
  const [isComparingOriginal, setIsComparingOriginal] = useState(false);
  const [heroError, setHeroError] = useState('');
  const [isLoadingMedia, setIsLoadingMedia] = useState(false);
  const [studioNotice, setStudioNotice] = useState('');

  // Mic recording
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);

  // Server export state
  const [exportFormat, setExportFormat] = useState<ExportFormat>('mp3');
  const [mp3Bitrate, setMp3Bitrate] = useState<Mp3Bitrate>(192);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportStatus, setExportStatus] = useState('');
  const [exportError, setExportError] = useState('');
  const [completedJob, setCompletedJob] = useState<JobStatusResponse | null>(null);

  // Mutable audio & DOM refs
  const ctxRef = useRef<AudioContext | null>(null);
  const graphRef = useRef<AudioGraphHandle | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const srcRef = useRef<AudioBufferSourceNode | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const videoSourcesRef = useRef<WeakMap<HTMLVideoElement, MediaElementAudioSourceNode>>(
    new WeakMap()
  );

  const mediaTypeRef = useRef(mediaType);
  const bufferRef = useRef(audioBuffer);
  const settingsRef = useRef(settings);
  const durationRef = useRef(duration);
  const playingRef = useRef(isPlaying);
  const loopRef = useRef(isLooping);
  const comparingRef = useRef(isComparingOriginal);
  const offsetRef = useRef(0);
  const startTimeRef = useRef(0);

  const mediaUrlRef = useRef<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordTimerRef = useRef<number | null>(null);
  const pollCancelRef = useRef<boolean>(false);
  const activeJobIdRef = useRef<string | null>(null);
  const downloadCleanupTimerRef = useRef<number | null>(null);

  mediaTypeRef.current = mediaType;
  bufferRef.current = audioBuffer;
  settingsRef.current = settings;
  durationRef.current = duration;
  loopRef.current = isLooping;
  comparingRef.current = isComparingOriginal;

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    try {
      window.localStorage.setItem('sada-theme', isDark ? 'dark' : 'light');
    } catch {
      // Ignore storage access errors
    }
  }, [isDark]);

  useEffect(() => {
    fetchServerHealth()
      .then((res) => {
        if (res.limits) setLimits(res.limits);
      })
      .catch(() => undefined);

    return () => {
      pollCancelRef.current = true;
      if (mediaUrlRef.current) URL.revokeObjectURL(mediaUrlRef.current);
      if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
      if (downloadCleanupTimerRef.current) window.clearTimeout(downloadCleanupTimerRef.current);
      if (activeJobIdRef.current) void deleteJobOnServer(activeJobIdRef.current);
    };
  }, []);

  const ensureAudioGraph = useCallback(() => {
    if (!ctxRef.current) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const graph = createAudioGraph(ctx);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      graph.out.connect(ctx.destination);
      graph.out.connect(analyser);
      graph.apply(settingsRef.current, comparingRef.current);

      ctxRef.current = ctx;
      graphRef.current = graph;
      analyserRef.current = analyser;
    }
    if (ctxRef.current.state === 'suspended') {
      void ctxRef.current.resume();
    }
    return {
      ctx: ctxRef.current,
      graph: graphRef.current!,
    };
  }, []);

  // Re-apply live DSP settings whenever settings or Compare toggle changes
  useEffect(() => {
    if (graphRef.current) {
      graphRef.current.apply(settings, isComparingOriginal);
    }
    if (mediaTypeRef.current === 'video' && videoRef.current) {
      videoRef.current.playbackRate = isComparingOriginal ? 1 : settings.speed;
    }
  }, [settings, isComparingOriginal]);

  const attachVideoElementToGraph = useCallback(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    const { ctx, graph } = ensureAudioGraph();
    if (!videoSourcesRef.current.has(videoEl)) {
      const source = ctx.createMediaElementSource(videoEl);
      source.connect(graph.input);
      videoSourcesRef.current.set(videoEl, source);
    }
    graph.fade.gain.cancelScheduledValues(0);
    graph.fade.gain.setValueAtTime(1, ctx.currentTime);
    videoEl.playbackRate = comparingRef.current ? 1 : settingsRef.current.speed;
  }, [ensureAudioGraph]);

  const getPlaybackPosition = useCallback((): number => {
    if (mediaTypeRef.current === 'video' && videoRef.current) {
      return videoRef.current.currentTime || 0;
    }
    const trimEnd = Math.min(durationRef.current, settingsRef.current.trim.end);
    if (!playingRef.current || !ctxRef.current) {
      return offsetRef.current;
    }
    const rate = comparingRef.current
      ? 1
      : settingsRef.current.speed * Math.pow(2, settingsRef.current.pitchSemitones / 12);
    const elapsed = (ctxRef.current.currentTime - startTimeRef.current) * rate;
    return Math.min(trimEnd, offsetRef.current + elapsed);
  }, []);

  const pausePlayback = useCallback(() => {
    if (mediaTypeRef.current === 'video' && videoRef.current) {
      videoRef.current.pause();
      offsetRef.current = videoRef.current.currentTime || 0;
      playingRef.current = false;
      setIsPlaying(false);
      return;
    }

    if (!playingRef.current) return;
    offsetRef.current = getPlaybackPosition();
    playingRef.current = false;
    setIsPlaying(false);
    const currentSrc = srcRef.current;
    srcRef.current = null;
    if (currentSrc) {
      try {
        currentSrc.onended = null;
        currentSrc.stop();
      } catch {
        // Ignore already-stopped source
      }
    }
  }, [getPlaybackPosition]);

  const startPlayback = useCallback(() => {
    if (mediaTypeRef.current === 'video' && videoRef.current) {
      attachVideoElementToGraph();
      const v = videoRef.current;
      const { start, end } = settingsRef.current.trim;
      if (v.currentTime < start || v.currentTime >= end - 0.05) {
        v.currentTime = start;
      }
      playingRef.current = true;
      setIsPlaying(true);
      void v.play().catch(() => {
        playingRef.current = false;
        setIsPlaying(false);
      });
      return;
    }

    const buf = bufferRef.current;
    if (!buf) return;
    const { ctx, graph } = ensureAudioGraph();
    const { start, end } = settingsRef.current.trim;
    const safeEnd = Math.min(buf.duration, end);
    const safeStart = Math.max(0, Math.min(start, safeEnd - 0.05));

    if (offsetRef.current < safeStart || offsetRef.current >= safeEnd - 0.05) {
      offsetRef.current = safeStart;
    }

    const src = ctx.createBufferSource();
    src.buffer = buf;
    const previewRate = comparingRef.current
      ? 1
      : settingsRef.current.speed * Math.pow(2, settingsRef.current.pitchSemitones / 12);
    src.playbackRate.value = Math.max(0.25, Math.min(4, previewRate));
    src.connect(graph.input);

    scheduleFades(
      graph,
      settingsRef.current,
      ctx.currentTime,
      offsetRef.current,
      safeEnd,
      Math.abs(offsetRef.current - safeStart) < 0.05
    );

    srcRef.current = src;
    startTimeRef.current = ctx.currentTime;
    playingRef.current = true;
    setIsPlaying(true);

    src.onended = () => {
      if (srcRef.current !== src || !playingRef.current) return;
      srcRef.current = null;
      playingRef.current = false;
      offsetRef.current = settingsRef.current.trim.start;
      if (loopRef.current) {
        startPlayback();
      } else {
        setIsPlaying(false);
      }
    };

    src.start(0, offsetRef.current, Math.max(0.01, safeEnd - offsetRef.current));
  }, [attachVideoElementToGraph, ensureAudioGraph]);

  // Enforce trim boundaries while playing video via MediaElementAudioSource
  useEffect(() => {
    if (!hasMedia || mediaType !== 'video' || !isPlaying) return;
    let raf = 0;
    const tick = () => {
      const v = videoRef.current;
      if (v && playingRef.current) {
        const { start, end } = settingsRef.current.trim;
        if (v.currentTime >= end - 0.03) {
          if (loopRef.current) {
            v.currentTime = start;
            void v.play();
          } else {
            v.pause();
            v.currentTime = start;
            playingRef.current = false;
            setIsPlaying(false);
            return;
          }
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [hasMedia, mediaType, isPlaying]);

  const seekTo = useCallback(
    (seconds: number) => {
      const { start, end } = settingsRef.current.trim;
      const clamped = Math.max(start, Math.min(end, seconds));
      if (mediaTypeRef.current === 'video' && videoRef.current) {
        videoRef.current.currentTime = clamped;
        offsetRef.current = clamped;
        return;
      }
      const wasPlaying = playingRef.current;
      if (wasPlaying) pausePlayback();
      offsetRef.current = clamped;
      if (wasPlaying) startPlayback();
    },
    [pausePlayback, startPlayback]
  );

  // Spacebar play/pause + Arrow seek keyboard shortcuts
  useEffect(() => {
    if (!hasMedia) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        if (playingRef.current) pausePlayback();
        else startPlayback();
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        seekTo(getPlaybackPosition() - 5);
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        seekTo(getPlaybackPosition() + 5);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hasMedia, getPlaybackPosition, pausePlayback, seekTo, startPlayback]);

  const commitSnapshot = useCallback(
    (nextSettings: EffectSettings) => {
      const snapshot = cloneEffectSettings(nextSettings);
      setHistory((prev) => {
        const sliced = prev.slice(0, historyIndex + 1);
        const updated = [...sliced, snapshot];
        return updated.length > 40 ? updated.slice(updated.length - 40) : updated;
      });
      setHistoryIndex((prev) => Math.min(39, prev + 1));
    },
    [historyIndex]
  );

  const updateSettings = useCallback(
    (updater: (prev: EffectSettings) => EffectSettings, commit = false) => {
      setSettings((prev) => {
        const next = updater(prev);
        if (commit) {
          commitSnapshot(next);
        }
        return next;
      });
      setActivePreset('مخصّص');
    },
    [commitSnapshot]
  );

  const handleCommitCurrent = useCallback(() => {
    commitSnapshot(settingsRef.current);
  }, [commitSnapshot]);

  const handleUndo = () => {
    if (historyIndex <= 0) return;
    const nextIdx = historyIndex - 1;
    setHistoryIndex(nextIdx);
    setSettings(cloneEffectSettings(history[nextIdx]));
    setActivePreset('تراجع');
  };

  const handleRedo = () => {
    if (historyIndex >= history.length - 1) return;
    const nextIdx = historyIndex + 1;
    setHistoryIndex(nextIdx);
    setSettings(cloneEffectSettings(history[nextIdx]));
    setActivePreset('إعادة');
  };

  const resetEffectsOnly = () => {
    const clean = cloneEffectSettings(DEFAULT_EFFECT_SETTINGS);
    clean.trim = { ...settingsRef.current.trim };
    setSettings(clean);
    commitSnapshot(clean);
    setActivePreset('الأصلي');
    setStudioNotice('تمت إعادة ضبط المؤثرات.');
  };

  const initializeEditorState = useCallback(
    (params: {
      kind: 'audio' | 'video';
      file: File | Blob;
      name: string;
      dur: number;
      wavePeaks: number[];
      decodedBuffer: AudioBuffer | null;
      objectUrl: string | null;
      notice: string;
    }) => {
      pausePlayback();
      if (mediaUrlRef.current && mediaUrlRef.current !== params.objectUrl) {
        URL.revokeObjectURL(mediaUrlRef.current);
      }
      mediaUrlRef.current = params.objectUrl;

      const initialEnd = Math.min(params.dur, limits.maxDurationSeconds);
      const initialSettings = cloneEffectSettings(DEFAULT_EFFECT_SETTINGS);
      initialSettings.trim = { start: 0, end: Math.max(0.1, initialEnd) };

      setMediaType(params.kind);
      setMediaFile(params.file);
      setMediaUrl(params.objectUrl);
      setFileName(params.name);
      setDuration(params.dur);
      setPeaks(params.wavePeaks);
      setAudioBuffer(params.decodedBuffer);
      setSettings(initialSettings);
      setHistory([cloneEffectSettings(initialSettings)]);
      setHistoryIndex(0);
      setActivePreset('الأصلي');
      setExportFormat(params.kind === 'video' ? 'mp4' : 'mp3');
      setCompletedJob(null);
      setExportError('');
      setExportProgress(0);
      setExportStatus('');
      setStudioNotice(params.notice);
      setActiveTab('fx');
      offsetRef.current = 0;
      setHasMedia(true);
    },
    [limits.maxDurationSeconds, pausePlayback]
  );

  const handleSelectFile = async (file: File) => {
    setHeroError('');
    if (file.size > limits.maxFileMb * 1024 * 1024) {
      setHeroError(
        `حجم الملف (${(file.size / (1024 * 1024)).toFixed(1)} م.ب) يتجاوز الحد الأقصى (${limits.maxFileMb} م.ب).`
      );
      return;
    }

    const kind = detectMediaKind(file);
    if (kind === 'unknown') {
      setHeroError(
        'نوع الملف غير مدعوم. الصيغ المدعومة: MP3, WAV, M4A, AAC, OGG, FLAC, MP4, MOV, WEBM, MKV.'
      );
      return;
    }

    setIsLoadingMedia(true);
    try {
      const { ctx } = ensureAudioGraph();
      if (kind === 'audio') {
        const arrayBuf = await file.arrayBuffer();
        const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
        const wavePeaks = computeWaveformPeaks(decoded.getChannelData(0), 600);
        initializeEditorState({
          kind: 'audio',
          file,
          name: file.name,
          dur: decoded.duration,
          wavePeaks,
          decodedBuffer: decoded,
          objectUrl: null,
          notice:
            decoded.duration > limits.maxDurationSeconds
              ? `تم تحميل الصوت كاملاً للمعاينة. حدّد ${limits.maxDurationSeconds} ثانية أو أقل للتصدير.`
              : '',
        });
      } else {
        const objectUrl = URL.createObjectURL(file);
        const probeVideo = document.createElement('video');
        probeVideo.preload = 'metadata';
        probeVideo.src = objectUrl;

        const videoDur = await new Promise<number>((resolve, reject) => {
          const timer = window.setTimeout(() => reject(new Error('timeout')), 7000);
          probeVideo.onloadedmetadata = () => {
            window.clearTimeout(timer);
            resolve(probeVideo.duration);
          };
          probeVideo.onerror = () => {
            window.clearTimeout(timer);
            reject(new Error('decode'));
          };
        }).catch(() => 0);

        // Try decoding waveform peaks from video audio track when browser supports codec
        let wavePeaks = buildFallbackWaveformPeaks(600);
        let fallbackDur = videoDur;
        if (file.size <= 120 * 1024 * 1024) {
          try {
            const arr = await file.arrayBuffer();
            const decoded = await ctx.decodeAudioData(arr.slice(0));
            wavePeaks = computeWaveformPeaks(decoded.getChannelData(0), 600);
            if (!fallbackDur || !Number.isFinite(fallbackDur)) {
              fallbackDur = decoded.duration;
            }
          } catch {
            // Browser may not decode MKV/AC3 directly; server FFprobe + FFmpeg still process it cleanly
          }
        }

        if (!fallbackDur || !Number.isFinite(fallbackDur) || fallbackDur <= 0) {
          URL.revokeObjectURL(objectUrl);
          setHeroError('تعذّر قراءة الفيديو أو أنه تالف أو بصيغة غير مدعومة في المتصفح.');
          return;
        }

        initializeEditorState({
          kind: 'video',
          file,
          name: file.name,
          dur: fallbackDur,
          wavePeaks,
          decodedBuffer: null,
          objectUrl,
          notice: 'تُطبّق المؤثرات مباشرة على صوت الفيديو أثناء التشغيل.',
        });
      }
    } catch {
      setHeroError('تعذّر قراءة الملف. تأكد من أن الملف سليم وغير تالف.');
    } finally {
      setIsLoadingMedia(false);
    }
  };

  const handleToggleRecord = async () => {
    setHeroError('');
    if (!isRecording) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const recorder = new MediaRecorder(stream);
        const chunks: Blob[] = [];
        recorder.ondataavailable = (e) => {
          if (e.data.size > 0) chunks.push(e.data);
        };
        recorder.onstop = async () => {
          stream.getTracks().forEach((t) => t.stop());
          if (recordTimerRef.current) {
            window.clearInterval(recordTimerRef.current);
            recordTimerRef.current = null;
          }
          const rawBlob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
          setIsLoadingMedia(true);
          try {
            const { ctx } = ensureAudioGraph();
            const decoded = await ctx.decodeAudioData(await rawBlob.arrayBuffer());
            const wavBlob = audioBufferToWavBlob(decoded);
            const stamp = new Date().toLocaleTimeString('ar-EG', {
              hour: '2-digit',
              minute: '2-digit',
            });
            initializeEditorState({
              kind: 'audio',
              file: wavBlob,
              name: `تسجيل ${stamp}.wav`,
              dur: decoded.duration,
              wavePeaks: computeWaveformPeaks(decoded.getChannelData(0), 600),
              decodedBuffer: decoded,
              objectUrl: null,
              notice: 'تم تسجيل الصوت بنجاح وجاهز للتعديل.',
            });
          } catch {
            setHeroError('تعذّر معالجة التسجيل الصوتي.');
          } finally {
            setIsLoadingMedia(false);
          }
        };

        mediaRecorderRef.current = recorder;
        recorder.start();
        setIsRecording(true);
        setRecordingSeconds(0);
        const startedAt = Date.now();
        recordTimerRef.current = window.setInterval(() => {
          setRecordingSeconds(Math.floor((Date.now() - startedAt) / 1000));
        }, 300);
      } catch {
        setHeroError(
          'تم رفض إذن الميكروفون أو لا يوجد ميكروفون متاح. اسمح بالوصول من إعدادات المتصفح.'
        );
      }
    } else {
      mediaRecorderRef.current?.stop();
      setIsRecording(false);
    }
  };

  const handleLoadDemo = () => {
    setHeroError('');
    const { ctx } = ensureAudioGraph();
    const demoBuf = createDemoAudioBuffer(ctx);
    const wavBlob = audioBufferToWavBlob(demoBuf);
    initializeEditorState({
      kind: 'audio',
      file: wavBlob,
      name: 'مقطع تجريبي - صدى.wav',
      dur: demoBuf.duration,
      wavePeaks: computeWaveformPeaks(demoBuf.getChannelData(0), 600),
      decodedBuffer: demoBuf,
      objectUrl: null,
      notice: 'مقطع تجريبي جاهز — جرّب التأثيرات الجاهزة ثم صدّره من الخادم.',
    });
  };

  const handleNewFile = () => {
    pausePlayback();
    pollCancelRef.current = true;
    if (activeJobIdRef.current) {
      void deleteJobOnServer(activeJobIdRef.current);
      activeJobIdRef.current = null;
    }
    if (mediaUrlRef.current) {
      URL.revokeObjectURL(mediaUrlRef.current);
      mediaUrlRef.current = null;
    }
    setHasMedia(false);
    setMediaFile(null);
    setMediaUrl(null);
    setAudioBuffer(null);
    setCompletedJob(null);
    setHeroError('');
    setExportError('');
  };

  const handleSelectPreset = (preset: PresetItem) => {
    const next = applyPresetPatch(settingsRef.current, preset);
    setSettings(next);
    commitSnapshot(next);
    setActivePreset(preset.name);
    setStudioNotice('');
  };

  const handleSaveCustomPreset = () => {
    const saved: PresetItem = {
      id: 'custom-session-preset',
      name: 'تأثير خاص بي',
      description: 'آخر إعدادات حفظتها خلال هذه الجلسة',
      patch: {
        volume: settings.volume,
        speed: settings.speed,
        pitchSemitones: settings.pitchSemitones,
        denoise: settings.denoise,
        clean: settings.clean,
        normalize: settings.normalize,
        eq: [...settings.eq] as [number, number, number, number, number],
        echo: { ...settings.echo },
        reverb: settings.reverb,
        drive: settings.drive,
        lowpass: settings.lowpass,
        chorus: settings.chorus,
        flanger: settings.flanger,
        tremolo: { ...settings.tremolo },
        robot: { ...settings.robot },
        pan: settings.pan,
        fadeIn: settings.fadeIn,
        fadeOut: settings.fadeOut,
      },
    };
    setCustomPreset(saved);
    setActivePreset(saved.name);
    setStudioNotice('تم حفظ «تأثير خاص بي» لهذه الجلسة.');
  };

  const handleExport = async () => {
    if (!mediaFile || isExporting) return;
    setExportError('');
    setCompletedJob(null);
    setIsExporting(true);
    setExportProgress(2);
    setExportStatus('جارٍ رفع الملف إلى الخادم...');
    pollCancelRef.current = false;

    if (activeJobIdRef.current) {
      void deleteJobOnServer(activeJobIdRef.current);
      activeJobIdRef.current = null;
    }

    try {
      const uploadRes = await uploadJobWithProgress(
        mediaFile,
        fileName || 'media.bin',
        {
          format: exportFormat,
          mp3Bitrate,
          settings: settingsRef.current,
        },
        (uploadPct) => {
          setExportProgress(Math.min(35, Math.round(uploadPct * 0.35)));
          setExportStatus(
            uploadPct < 100
              ? `جارٍ رفع الملف (${uploadPct}%)...`
              : 'جارٍ فحص الملف وبدء المعالجة...'
          );
        }
      );

      activeJobIdRef.current = uploadRes.jobId;
      setExportProgress(38);
      setExportStatus('جارٍ المعالجة عبر FFmpeg على الخادم...');

      while (!pollCancelRef.current) {
        await new Promise((r) => setTimeout(r, 750));
        if (pollCancelRef.current) break;

        const job = await fetchJobStatus(uploadRes.jobId);
        if (job.status === 'queued') {
          setExportStatus('في طابور المعالجة...');
          setExportProgress(40);
        } else if (job.status === 'processing') {
          setExportStatus('جارٍ تطبيق الفلاتر والترميز...');
          setExportProgress(Math.min(98, 40 + Math.round(job.progress * 0.58)));
        } else if (job.status === 'done') {
          setExportProgress(100);
          setExportStatus('اكتملت المعالجة بنجاح!');
          setCompletedJob(job);
          break;
        } else if (job.status === 'error') {
          throw new Error(job.error || 'فشلت معالجة الملف على الخادم.');
        }
      }
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : 'تعذّر إكمال التصدير. حاول مرة أخرى.'
      );
      setExportProgress(0);
      setExportStatus('');
    } finally {
      setIsExporting(false);
    }
  };

  const handleDownloadedCleanup = (jobId: string) => {
    if (downloadCleanupTimerRef.current) {
      window.clearTimeout(downloadCleanupTimerRef.current);
    }
    // Give the browser time to finish streaming the attachment, then clean up on server
    downloadCleanupTimerRef.current = window.setTimeout(() => {
      void deleteJobOnServer(jobId);
      if (activeJobIdRef.current === jobId) {
        activeJobIdRef.current = null;
      }
      setCompletedJob((prev) => (prev?.jobId === jobId ? null : prev));
      setExportStatus('تم تنزيل الملف وحذف النسخة المؤقتة من الخادم.');
    }, 8000);
  };

  const handleDeleteServerFile = async (jobId: string) => {
    await deleteJobOnServer(jobId);
    if (activeJobIdRef.current === jobId) {
      activeJobIdRef.current = null;
    }
    setCompletedJob(null);
    setExportStatus('تم حذف الملف من الخادم.');
  };

  const selectedSpan = Math.max(0, settings.trim.end - settings.trim.start);

  return (
    <div className="min-h-screen pb-24 sm:pb-10">
      <Header
        hasMedia={hasMedia}
        isDark={isDark}
        canUndo={historyIndex > 0}
        canRedo={historyIndex < history.length - 1}
        onToggleTheme={() => setIsDark((d) => !d)}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onResetEffects={resetEffectsOnly}
        onNewFile={handleNewFile}
      />

      <main className="mx-auto max-w-xl px-3 pt-3 sm:px-4 sm:pt-4">
        {!hasMedia ? (
          <HeroUpload
            isRecording={isRecording}
            recordingSeconds={recordingSeconds}
            errorMessage={heroError}
            isLoadingMedia={isLoadingMedia}
            maxDurationSeconds={limits.maxDurationSeconds}
            maxFileMb={limits.maxFileMb}
            onSelectFile={(file) => void handleSelectFile(file)}
            onToggleRecord={() => void handleToggleRecord()}
            onLoadDemo={handleLoadDemo}
          />
        ) : (
          <div className="space-y-3">
            <WaveformPanel
              mediaType={mediaType}
              mediaUrl={mediaUrl}
              videoRef={videoRef}
              fileName={fileName}
              peaks={peaks}
              duration={duration}
              maxDurationSeconds={limits.maxDurationSeconds}
              currentTime={getPlaybackPosition()}
              trim={settings.trim}
              isPlaying={isPlaying}
              isLooping={isLooping}
              isComparingOriginal={isComparingOriginal}
              activePreset={activePreset}
              noticeMessage={studioNotice}
              analyser={analyserRef.current}
              getPlaybackPosition={getPlaybackPosition}
              onTogglePlay={() => (playingRef.current ? pausePlayback() : startPlayback())}
              onSeek={seekTo}
              onTrimChange={(nextTrim: TrimRange, commit: boolean) => {
                setSettings((prev) => {
                  const next = { ...prev, trim: nextTrim };
                  if (commit) commitSnapshot(next);
                  return next;
                });
              }}
              onSetFirstWindowTrim={() => {
                const nextTrim = {
                  start: 0,
                  end: Math.min(duration, limits.maxDurationSeconds),
                };
                setSettings((prev) => {
                  const next = { ...prev, trim: nextTrim };
                  commitSnapshot(next);
                  return next;
                });
                seekTo(0);
              }}
              onToggleLoop={() => setIsLooping((l) => !l)}
              onSetComparing={setIsComparingOriginal}
              onVideoLoadedMetadata={() => {
                const v = videoRef.current;
                if (v && Number.isFinite(v.duration) && v.duration > 0) {
                  setDuration(v.duration);
                }
                attachVideoElementToGraph();
              }}
              onVideoEnded={() => {
                if (loopRef.current && videoRef.current) {
                  videoRef.current.currentTime = settingsRef.current.trim.start;
                  void videoRef.current.play();
                } else {
                  playingRef.current = false;
                  setIsPlaying(false);
                }
              }}
            />

            <DesktopTabRail activeTab={activeTab} onSelectTab={setActiveTab} />

            {activeTab === 'fx' && (
              <PresetsPanel
                presets={PRESETS}
                activePreset={activePreset}
                customPreset={customPreset}
                onSelectPreset={handleSelectPreset}
                onSaveCustomPreset={handleSaveCustomPreset}
              />
            )}

            {activeTab === 'tone' && (
              <TonePanel
                settings={settings}
                onUpdate={updateSettings}
                onCommit={handleCommitCurrent}
              />
            )}

            {activeTab === 'eq' && (
              <EqPanel
                settings={settings}
                onUpdate={updateSettings}
                onCommit={handleCommitCurrent}
              />
            )}

            {activeTab === 'echo' && (
              <EchoPanel
                settings={settings}
                onUpdate={updateSettings}
                onCommit={handleCommitCurrent}
              />
            )}

            {activeTab === 'mod' && (
              <CreativePanel
                settings={settings}
                onUpdate={updateSettings}
                onCommit={handleCommitCurrent}
              />
            )}

            {activeTab === 'out' && (
              <ExportPanel
                mediaType={mediaType}
                format={exportFormat}
                mp3Bitrate={mp3Bitrate}
                selectedDuration={selectedSpan}
                maxDurationSeconds={limits.maxDurationSeconds}
                isExporting={isExporting}
                progress={exportProgress}
                statusMessage={exportStatus}
                errorMessage={exportError}
                completedJob={completedJob}
                onSelectFormat={setExportFormat}
                onSelectBitrate={setMp3Bitrate}
                onExport={() => void handleExport()}
                onDownloaded={handleDownloadedCleanup}
                onDeleteServerFile={(id) => void handleDeleteServerFile(id)}
                onResetAll={resetEffectsOnly}
              />
            )}
          </div>
        )}
      </main>

      {hasMedia && <MobileBottomNav activeTab={activeTab} onSelectTab={setActiveTab} />}
    </div>
  );
}
