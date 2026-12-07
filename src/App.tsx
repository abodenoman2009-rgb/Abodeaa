import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AudioEffectSettings,
  ExportFormat,
  NumericEffectKey,
  PresetDefinition,
  TabId,
  TrimRange,
} from './types/audio';
import {
  DEFAULT_SETTINGS,
  TABS,
  applyPresetToSettings,
  buildExportFilename,
  cloneSettings,
  computeWaveformPeaks,
  isVideoFile,
} from './utils/audioPresets';
import {
  createAudioGraph,
  createDemoAudioBuffer,
  renderAndExportAudio,
  scheduleFades,
  type AudioGraphHandle,
} from './utils/audioEngine';
import {
  VideoExtractionError,
  extractAudioFromVideo,
} from './utils/videoExtractor';
import { Header } from './components/Header';
import { HeroUpload } from './components/HeroUpload';
import { WaveformPanel } from './components/WaveformPanel';
import { PresetsPanel } from './components/PresetsPanel';
import { EqPanel, SliderGroupPanel } from './components/EffectSlidersPanel';
import { ExportPanel } from './components/ExportPanel';
import { DesktopTabRail, MobileBottomNav } from './components/BottomNav';

function readSavedTheme(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const saved = window.localStorage.getItem('sada-theme');
    if (saved === 'dark') return true;
    if (saved === 'light') return false;
  } catch {
    // Ignore storage access errors in restricted third-party iframes
  }
  try {
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  } catch {
    return false;
  }
}

export default function App() {
  const [isDark, setIsDark] = useState<boolean>(readSavedTheme);

  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [fileName, setFileName] = useState<string>('');
  const [peaks, setPeaks] = useState<number[]>([]);
  const [trim, setTrim] = useState<TrimRange>({ start: 0, end: 1 });
  const [settings, setSettings] = useState<AudioEffectSettings>(() =>
    cloneSettings(DEFAULT_SETTINGS)
  );
  const [activePreset, setActivePreset] = useState<string>('الأصلي');
  const [activeTab, setActiveTab] = useState<TabId>('fx');
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isLooping, setIsLooping] = useState<boolean>(false);
  const [heroMessage, setHeroMessage] = useState<string>('');
  const [extractProgress, setExtractProgress] = useState<number | null>(null);
  const [studioNotice, setStudioNotice] = useState<string>('');
  const [isBusy, setIsBusy] = useState<boolean>(false);

  // Recording state
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [recordingSeconds, setRecordingSeconds] = useState<number>(0);

  // Export state
  const [exportFormat, setExportFormat] = useState<ExportFormat>('mp3');
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [exportProgress, setExportProgress] = useState<number>(0);
  const [exportMessage, setExportMessage] = useState<string>('');
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [downloadName, setDownloadName] = useState<string>('audio-صدى.mp3');

  // Web Audio mutable refs
  const ctxRef = useRef<AudioContext | null>(null);
  const graphRef = useRef<AudioGraphHandle | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const srcRef = useRef<AudioBufferSourceNode | null>(null);
  const bufferRef = useRef<AudioBuffer | null>(null);
  const settingsRef = useRef<AudioEffectSettings>(settings);
  const trimRef = useRef<TrimRange>(trim);
  const playingRef = useRef<boolean>(false);
  const loopRef = useRef<boolean>(isLooping);
  const offsetRef = useRef<number>(0);
  const startTimeRef = useRef<number>(0);

  // Recording refs
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordTimerRef = useRef<number | null>(null);
  const downloadUrlRef = useRef<string | null>(null);

  settingsRef.current = settings;
  trimRef.current = trim;
  loopRef.current = isLooping;
  bufferRef.current = audioBuffer;

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    try {
      window.localStorage.setItem('sada-theme', isDark ? 'dark' : 'light');
    } catch {
      // Ignore storage access errors in restricted third-party iframes
    }
  }, [isDark]);

  useEffect(() => {
    return () => {
      if (downloadUrlRef.current) {
        URL.revokeObjectURL(downloadUrlRef.current);
      }
      if (recordTimerRef.current) {
        window.clearInterval(recordTimerRef.current);
      }
    };
  }, []);

  const ensureAudioContext = useCallback(() => {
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
      graph.apply(settingsRef.current);

      ctxRef.current = ctx;
      graphRef.current = graph;
      analyserRef.current = analyser;
    }
    if (ctxRef.current.state === 'suspended') {
      void ctxRef.current.resume();
    }
    return ctxRef.current;
  }, []);

  const getTrimSeconds = useCallback(() => {
    const buf = bufferRef.current;
    const dur = buf ? buf.duration : 0;
    const t = trimRef.current;
    return {
      dur,
      startSec: t.start * dur,
      endSec: t.end * dur,
    };
  }, []);

  const getPlaybackPosition = useCallback(() => {
    const { endSec } = getTrimSeconds();
    if (!playingRef.current || !ctxRef.current) {
      return offsetRef.current;
    }
    const elapsed = (ctxRef.current.currentTime - startTimeRef.current) * settingsRef.current.rate;
    return Math.min(endSec, offsetRef.current + elapsed);
  }, [getTrimSeconds]);

  const rebasePlaybackOffset = useCallback(() => {
    if (playingRef.current && ctxRef.current) {
      offsetRef.current = getPlaybackPosition();
      startTimeRef.current = ctxRef.current.currentTime;
    }
  }, [getPlaybackPosition]);

  const pausePlayback = useCallback(() => {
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
        // Ignore already-stopped source errors
      }
    }
  }, [getPlaybackPosition]);

  const startPlayback = useCallback(() => {
    const buf = bufferRef.current;
    if (!buf) return;
    const ctx = ensureAudioContext();
    const graph = graphRef.current;
    if (!graph) return;

    const { startSec, endSec } = getTrimSeconds();
    if (offsetRef.current < startSec || offsetRef.current >= endSec - 0.05) {
      offsetRef.current = startSec;
    }

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = settingsRef.current.rate;
    src.connect(graph.input);
    scheduleFades(
      graph,
      settingsRef.current,
      ctx.currentTime,
      offsetRef.current,
      endSec,
      Math.abs(offsetRef.current - startSec) < 0.05
    );

    srcRef.current = src;
    startTimeRef.current = ctx.currentTime;
    playingRef.current = true;
    setIsPlaying(true);

    src.onended = () => {
      if (srcRef.current !== src || !playingRef.current) return;
      srcRef.current = null;
      playingRef.current = false;
      offsetRef.current = getTrimSeconds().startSec;
      if (loopRef.current) {
        startPlayback();
      } else {
        setIsPlaying(false);
      }
    };

    src.start(0, offsetRef.current, Math.max(0.01, endSec - offsetRef.current));
  }, [ensureAudioContext, getTrimSeconds]);

  const seekTo = useCallback(
    (seconds: number) => {
      const wasPlaying = playingRef.current;
      if (wasPlaying) pausePlayback();
      const { startSec, endSec } = getTrimSeconds();
      offsetRef.current = Math.max(startSec, Math.min(endSec, seconds));
      if (wasPlaying) startPlayback();
    },
    [getTrimSeconds, pausePlayback, startPlayback]
  );

  const loadDecodedBuffer = useCallback(
    (decoded: AudioBuffer, name: string) => {
      pausePlayback();
      const nextPeaks = computeWaveformPeaks(decoded.getChannelData(0), 600);
      const resetSettings = cloneSettings(DEFAULT_SETTINGS);

      bufferRef.current = decoded;
      trimRef.current = { start: 0, end: 1 };
      settingsRef.current = resetSettings;
      offsetRef.current = 0;

      if (graphRef.current) {
        graphRef.current.apply(resetSettings);
      }

      if (downloadUrlRef.current) {
        URL.revokeObjectURL(downloadUrlRef.current);
        downloadUrlRef.current = null;
      }

      setAudioBuffer(decoded);
      setFileName(name);
      setPeaks(nextPeaks);
      setTrim({ start: 0, end: 1 });
      setSettings(resetSettings);
      setActivePreset('الأصلي');
      setActiveTab('fx');
      setExportProgress(0);
      setExportMessage('');
      setDownloadUrl(null);
      setHeroMessage('');
      setExtractProgress(null);
    },
    [pausePlayback]
  );

  const handleSelectFile = async (file: File) => {
    setIsBusy(true);
    setStudioNotice('');

    if (isVideoFile(file)) {
      setExtractProgress(5);
      setHeroMessage('جارٍ فحص الفيديو...');
      try {
        const ctx = ensureAudioContext();
        const { audioBuffer: extracted, extractedName } = await extractAudioFromVideo(
          file,
          ctx,
          (pct, msg) => {
            setExtractProgress(pct);
            setHeroMessage(msg);
          }
        );
        setExtractProgress(100);
        setHeroMessage('تم استخراج الصوت بنجاح');
        await new Promise((r) => setTimeout(r, 250));
        loadDecodedBuffer(extracted, extractedName);
        setStudioNotice('تم استخراج الصوت من الفيديو بنجاح');
      } catch (err) {
        setExtractProgress(null);
        if (err instanceof VideoExtractionError) {
          setHeroMessage(err.message);
        } else {
          setHeroMessage('تعذر استخراج الصوت من الفيديو. جرّب صيغة MP4 أو MOV أو WebM.');
        }
      } finally {
        setIsBusy(false);
      }
      return;
    }

    setExtractProgress(null);
    setHeroMessage('جارٍ قراءة الملف...');
    try {
      const ctx = ensureAudioContext();
      const arrayBuffer = await file.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arrayBuffer);
      loadDecodedBuffer(decoded, file.name);
      setStudioNotice('');
    } catch {
      setHeroMessage('تعذر قراءة الملف. جرّب MP3 أو WAV أو M4A.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleLoadDemo = useCallback(() => {
    setIsBusy(true);
    try {
      const ctx = ensureAudioContext();
      const demo = createDemoAudioBuffer(ctx);
      loadDecodedBuffer(demo, 'مقطع تجريبي - ستوديو صدى.wav');
    } catch {
      setHeroMessage('تعذر إنشاء المقطع التجريبي.');
    } finally {
      setIsBusy(false);
    }
  }, [ensureAudioContext, loadDecodedBuffer]);

  // ?autostart=1 support for instant studio entry
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1' && !bufferRef.current) {
      handleLoadDemo();
    }
  }, [handleLoadDemo]);

  const handleToggleRecord = async () => {
    if (mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      const chunks: BlobPart[] = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        mediaRecorderRef.current = null;
        if (recordTimerRef.current) {
          window.clearInterval(recordTimerRef.current);
          recordTimerRef.current = null;
        }
        setIsRecording(false);
        setRecordingSeconds(0);
        setHeroMessage('جارٍ معالجة التسجيل...');
        setIsBusy(true);
        try {
          const ctx = ensureAudioContext();
          const blob = new Blob(chunks);
          const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
          loadDecodedBuffer(decoded, 'تسجيل جديد');
        } catch {
          setHeroMessage('تعذر معالجة التسجيل.');
        } finally {
          setIsBusy(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
      setRecordingSeconds(0);
      setHeroMessage('جارٍ التسجيل...');
      recordTimerRef.current = window.setInterval(() => {
        setRecordingSeconds((prev) => prev + 1);
      }, 1000);
    } catch {
      setHeroMessage('لم يُسمح باستخدام الميكروفون. فعّل الإذن ثم أعد المحاولة.');
    }
  };

  const applySettingsUpdate = useCallback(
    (nextSettings: AudioEffectSettings, presetLabel?: string) => {
      rebasePlaybackOffset();
      settingsRef.current = nextSettings;
      setSettings(nextSettings);
      if (presetLabel !== undefined) {
        setActivePreset(presetLabel);
      }
      if (graphRef.current) {
        graphRef.current.apply(nextSettings);
      }
      if (srcRef.current && playingRef.current) {
        srcRef.current.playbackRate.value = nextSettings.rate;
      }
    },
    [rebasePlaybackOffset]
  );

  const handleSelectPreset = (preset: PresetDefinition) => {
    const next = applyPresetToSettings(settingsRef.current, preset);
    applySettingsUpdate(next, preset.name);
  };

  const handleChangeParam = (key: NumericEffectKey, value: number) => {
    const next: AudioEffectSettings = {
      ...cloneSettings(settingsRef.current),
      [key]: value,
    };
    applySettingsUpdate(next, 'مخصص');
  };

  const handleToggleClean = (checked: boolean) => {
    const next: AudioEffectSettings = {
      ...cloneSettings(settingsRef.current),
      clean: checked,
    };
    applySettingsUpdate(next, 'مخصص');
  };

  const handleChangeEqBand = (index: number, value: number) => {
    const nextEq = [...settingsRef.current.eq] as [number, number, number, number, number];
    nextEq[index] = value;
    const next: AudioEffectSettings = {
      ...cloneSettings(settingsRef.current),
      eq: nextEq,
    };
    applySettingsUpdate(next, 'مخصص');
  };

  const handleResetAll = () => {
    applySettingsUpdate(cloneSettings(DEFAULT_SETTINGS), 'الأصلي');
  };

  const handleTrimChange = (nextTrim: TrimRange, commit: boolean) => {
    trimRef.current = nextTrim;
    setTrim(nextTrim);
    if (commit && bufferRef.current) {
      const dur = bufferRef.current.duration;
      const startSec = nextTrim.start * dur;
      const endSec = nextTrim.end * dur;
      if (offsetRef.current < startSec || offsetRef.current > endSec) {
        seekTo(startSec);
      } else if (playingRef.current) {
        seekTo(getPlaybackPosition());
      }
    }
  };

  const handleResetTrim = () => {
    handleTrimChange({ start: 0, end: 1 }, true);
  };

  const handleNewFile = () => {
    pausePlayback();
    bufferRef.current = null;
    setAudioBuffer(null);
    setPeaks([]);
    setFileName('');
    setHeroMessage('');
    setExtractProgress(null);
    setStudioNotice('');
    setExportProgress(0);
    setExportMessage('');
    if (downloadUrlRef.current) {
      URL.revokeObjectURL(downloadUrlRef.current);
      downloadUrlRef.current = null;
    }
    setDownloadUrl(null);
  };

  const handleExport = async () => {
    if (!audioBuffer || isExporting) return;
    setIsExporting(true);
    setExportProgress(5);
    setExportMessage('جارٍ تطبيق التأثيرات...');

    try {
      const startSec = trim.start * audioBuffer.duration;
      const endSec = trim.end * audioBuffer.duration;
      const blob = await renderAndExportAudio(
        audioBuffer,
        settings,
        startSec,
        endSec,
        exportFormat,
        (pct, msg) => {
          setExportProgress(pct);
          setExportMessage(msg);
        }
      );

      if (downloadUrlRef.current) {
        URL.revokeObjectURL(downloadUrlRef.current);
      }
      const url = URL.createObjectURL(blob);
      const outName = buildExportFilename(fileName, exportFormat);
      downloadUrlRef.current = url;
      setDownloadUrl(url);
      setDownloadName(outName);

      // Trigger standard browser download
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = outName;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
    } catch {
      setExportMessage('تعذر التصدير. جرّب مقطعاً أقصر أو أعد المحاولة.');
    } finally {
      setIsExporting(false);
    }
  };

  // Spacebar shortcut for Play/Pause
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || !bufferRef.current) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag && /^(INPUT|BUTTON|TEXTAREA|SELECT|A)$/.test(tag)) return;
      e.preventDefault();
      if (playingRef.current) {
        pausePlayback();
      } else {
        startPlayback();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [pausePlayback, startPlayback]);

  const activeTabMeta = TABS.find((t) => t.id === activeTab)!;

  return (
    <div
      data-state={audioBuffer ? (isPlaying ? 'playing' : 'ready') : 'empty'}
      className="min-h-dvh pb-[calc(84px+env(safe-area-inset-bottom,0px))] lg:pb-10"
    >
      <Header
        hasAudio={Boolean(audioBuffer)}
        isDark={isDark}
        onToggleTheme={() => setIsDark((prev) => !prev)}
        onNewFile={handleNewFile}
      />

      <main className="mx-auto max-w-5xl px-3.5 pt-4">
        {!audioBuffer ? (
          <HeroUpload
            isRecording={isRecording}
            recordingSeconds={recordingSeconds}
            statusMessage={heroMessage}
            extractProgress={extractProgress}
            isBusy={isBusy}
            onSelectFile={handleSelectFile}
            onToggleRecord={handleToggleRecord}
            onLoadDemo={handleLoadDemo}
          />
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] lg:items-start lg:gap-5">
            <div className="lg:sticky lg:top-20">
              <WaveformPanel
                fileName={fileName}
                peaks={peaks}
                duration={audioBuffer.duration}
                currentTime={getPlaybackPosition()}
                trim={trim}
                isPlaying={isPlaying}
                isLooping={isLooping}
                activePreset={activePreset}
                noticeMessage={studioNotice}
                analyser={analyserRef.current}
                getPlaybackPosition={getPlaybackPosition}
                onTogglePlay={() => (isPlaying ? pausePlayback() : startPlayback())}
                onSeek={seekTo}
                onTrimChange={handleTrimChange}
                onResetTrim={handleResetTrim}
                onToggleLoop={() => setIsLooping((prev) => !prev)}
              />
            </div>

            <div className="space-y-3">
              <DesktopTabRail activeTab={activeTab} onSelectTab={setActiveTab} />

              {activeTab === 'fx' && (
                <PresetsPanel
                  activePreset={activePreset}
                  onSelectPreset={handleSelectPreset}
                />
              )}

              {activeTab === 'tone' && (
                <SliderGroupPanel
                  title={activeTabMeta.title}
                  subtitle={activeTabMeta.subtitle}
                  group="tone"
                  settings={settings}
                  showCleanToggle
                  onChangeParam={handleChangeParam}
                  onToggleClean={handleToggleClean}
                />
              )}

              {activeTab === 'eq' && (
                <EqPanel eq={settings.eq} onChangeBand={handleChangeEqBand} />
              )}

              {activeTab === 'echo' && (
                <SliderGroupPanel
                  title={activeTabMeta.title}
                  subtitle={activeTabMeta.subtitle}
                  group="echo"
                  settings={settings}
                  onChangeParam={handleChangeParam}
                />
              )}

              {activeTab === 'mod' && (
                <SliderGroupPanel
                  title={activeTabMeta.title}
                  subtitle={activeTabMeta.subtitle}
                  group="mod"
                  settings={settings}
                  onChangeParam={handleChangeParam}
                />
              )}

              {activeTab === 'out' && (
                <ExportPanel
                  format={exportFormat}
                  selectedDuration={(trim.end - trim.start) * audioBuffer.duration}
                  isExporting={isExporting}
                  progress={exportProgress}
                  statusMessage={exportMessage}
                  downloadUrl={downloadUrl}
                  downloadName={downloadName}
                  onSelectFormat={setExportFormat}
                  onExport={handleExport}
                  onResetAll={handleResetAll}
                />
              )}
            </div>
          </div>
        )}
      </main>

      {audioBuffer && (
        <MobileBottomNav activeTab={activeTab} onSelectTab={setActiveTab} />
      )}
    </div>
  );
}
