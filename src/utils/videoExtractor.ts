import { FFmpeg, FFFSType } from '@ffmpeg/ffmpeg';
import { fetchFile, toBlobURL } from '@ffmpeg/util';
import {
  buildExtractedAudioName,
  detectNoAudioFromLogs,
  encodeWavBytes,
} from './audioPresets';

export type VideoExtractionErrorCode =
  | 'NO_AUDIO_TRACK'
  | 'UNSUPPORTED_FORMAT'
  | 'MEMORY_LIMIT';

export class VideoExtractionError extends Error {
  code: VideoExtractionErrorCode;

  constructor(code: VideoExtractionErrorCode, message: string) {
    super(message);
    this.name = 'VideoExtractionError';
    this.code = code;
  }
}

let ffmpegInstance: FFmpeg | null = null;
let ffmpegLoadPromise: Promise<FFmpeg> | null = null;
let coreBlobUrl: string | null = null;
let wasmBlobUrl: string | null = null;

async function ensureFFmpeg(
  onProgress?: (pct: number, message: string) => void
): Promise<FFmpeg> {
  if (ffmpegInstance?.loaded) {
    return ffmpegInstance;
  }
  if (ffmpegLoadPromise) {
    return ffmpegLoadPromise;
  }

  ffmpegLoadPromise = (async () => {
    onProgress?.(12, 'جارٍ تهيئة محرك استخراج الصوت...');
    const ffmpeg = new FFmpeg();

    if (!coreBlobUrl) {
      coreBlobUrl = await toBlobURL('/ffmpeg/ffmpeg-core.js', 'text/javascript');
    }
    if (!wasmBlobUrl) {
      wasmBlobUrl = await toBlobURL('/ffmpeg/ffmpeg-core.wasm', 'application/wasm');
    }

    await ffmpeg.load({
      coreURL: coreBlobUrl,
      wasmURL: wasmBlobUrl,
    });

    ffmpegInstance = ffmpeg;
    return ffmpeg;
  })();

  try {
    return await ffmpegLoadPromise;
  } catch (err) {
    ffmpegLoadPromise = null;
    ffmpegInstance = null;
    throw err;
  }
}

async function decodeWithBrowserFallback(
  file: File,
  ctx: AudioContext
): Promise<AudioBuffer> {
  // Avoid OOM on very large videos during fallback
  const maxFallbackBytes = 150 * 1024 * 1024;
  if (file.size > maxFallbackBytes) {
    throw new VideoExtractionError(
      'MEMORY_LIMIT',
      'حجم الفيديو كبير جداً للمعالجة الاحتياطية على هذا الجهاز.'
    );
  }
  const ab = await file.arrayBuffer();
  return ctx.decodeAudioData(ab);
}

export async function extractAudioFromVideo(
  file: File,
  ctx: AudioContext,
  onProgress: (pct: number, message: string) => void
): Promise<{ audioBuffer: AudioBuffer; extractedName: string }> {
  const extractedName = buildExtractedAudioName(file.name);
  onProgress(5, 'جارٍ فحص الفيديو...');

  let ffmpeg: FFmpeg;
  try {
    ffmpeg = await ensureFFmpeg(onProgress);
  } catch {
    // Fallback to native browser decoding if WASM fails to load
    onProgress(45, 'جارٍ استخراج الصوت من الفيديو...');
    try {
      const audioBuffer = await decodeWithBrowserFallback(file, ctx);
      onProgress(100, 'تم استخراج الصوت بنجاح');
      return { audioBuffer, extractedName };
    } catch (err) {
      if (err instanceof VideoExtractionError) throw err;
      throw new VideoExtractionError(
        'UNSUPPORTED_FORMAT',
        'تعذر استخراج الصوت من هذا الفيديو. جرّب صيغة MP4 أو MOV أو WebM.'
      );
    }
  }

  const extMatch = file.name.match(/\.([a-z0-9]+)$/i);
  const ext = extMatch ? extMatch[1].toLowerCase() : 'mp4';
  const safeInputName = `source_video.${ext}`;
  const mountDir = `/work_in_${Date.now()}`;
  const outName = `extracted_${Date.now()}.wav`;

  const logs: string[] = [];
  const onLog = ({ message }: { message: string }) => {
    logs.push(message);
  };
  const onFFmpegProgress = ({ progress }: { progress: number }) => {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
    const pct = Math.round(25 + clamped * 60);
    onProgress(pct, 'جارٍ استخراج الصوت من الفيديو...');
  };

  ffmpeg.on('log', onLog);
  ffmpeg.on('progress', onFFmpegProgress);

  let usedMount = false;
  let wroteMemFile = false;

  try {
    onProgress(22, 'جارٍ قراءة مسار الصوت...');
    try {
      await ffmpeg.createDir(mountDir);
      const mounted = await ffmpeg.mount(
        FFFSType.WORKERFS,
        { blobs: [{ name: safeInputName, data: file }] },
        mountDir
      );
      usedMount = Boolean(mounted);
    } catch {
      usedMount = false;
    }

    let inputPath = `${mountDir}/${safeInputName}`;
    if (!usedMount) {
      // Fallback: write to MEMFS if WORKERFS is unavailable
      if (file.size > 250 * 1024 * 1024) {
        throw new VideoExtractionError(
          'MEMORY_LIMIT',
          'حجم الفيديو يتجاوز الذاكرة المتاحة في هذا المتصفح.'
        );
      }
      await ffmpeg.writeFile(safeInputName, await fetchFile(file));
      wroteMemFile = true;
      inputPath = safeInputName;
    }

    onProgress(28, 'جارٍ استخراج الصوت من الفيديو...');

    // -vn -sn -dn skips video/subtitles for speed & memory safety;
    // -acodec pcm_s16le preserves original sample rate and channels cleanly.
    const exitCode = await ffmpeg.exec([
      '-vn',
      '-sn',
      '-dn',
      '-i',
      inputPath,
      '-map',
      '0:a:0',
      '-acodec',
      'pcm_s16le',
      '-f',
      'wav',
      outName,
    ]);

    if (exitCode !== 0) {
      if (detectNoAudioFromLogs(logs)) {
        throw new VideoExtractionError(
          'NO_AUDIO_TRACK',
          'هذا الفيديو لا يحتوي على مسار صوتي.'
        );
      }
      // Try browser fallback for containers FFmpeg WASM couldn't decode directly
      try {
        onProgress(70, 'جارٍ تجربة فك الترميز المباشر...');
        const audioBuffer = await decodeWithBrowserFallback(file, ctx);
        onProgress(100, 'تم استخراج الصوت بنجاح');
        return { audioBuffer, extractedName };
      } catch (err) {
        if (err instanceof VideoExtractionError) throw err;
        throw new VideoExtractionError(
          'UNSUPPORTED_FORMAT',
          'تعذر فك ترميز الصوت في هذا الفيديو. جرّب صيغة MP4 أو MOV أو WebM.'
        );
      }
    }

    onProgress(88, 'جارٍ تجهيز الموجة الصوتية...');
    const fileData = await ffmpeg.readFile(outName);
    if (!(fileData instanceof Uint8Array) || fileData.byteLength <= 44) {
      throw new VideoExtractionError(
        'NO_AUDIO_TRACK',
        'هذا الفيديو لا يحتوي على مسار صوتي.'
      );
    }

    // Copy into standalone ArrayBuffer so WASM heap can be freed immediately
    const wavBuffer = fileData.buffer.slice(
      fileData.byteOffset,
      fileData.byteOffset + fileData.byteLength
    ) as ArrayBuffer;

    let audioBuffer: AudioBuffer;
    try {
      audioBuffer = await ctx.decodeAudioData(wavBuffer);
    } catch {
      throw new VideoExtractionError(
        'MEMORY_LIMIT',
        'تعذر تحميل الصوت المستخرج في الذاكرة. جرّب فيديو أقصر.'
      );
    }

    onProgress(100, 'تم استخراج الصوت بنجاح');
    return { audioBuffer, extractedName };
  } finally {
    ffmpeg.off('log', onLog);
    ffmpeg.off('progress', onFFmpegProgress);
    try {
      await ffmpeg.deleteFile(outName);
    } catch {
      // Ignore cleanup errors
    }
    if (wroteMemFile) {
      try {
        await ffmpeg.deleteFile(safeInputName);
      } catch {
        // Ignore cleanup errors
      }
    }
    if (usedMount) {
      try {
        await ffmpeg.unmount(mountDir);
      } catch {
        // Ignore cleanup errors
      }
      try {
        await ffmpeg.deleteDir(mountDir);
      } catch {
        // Ignore cleanup errors
      }
    } else {
      try {
        await ffmpeg.deleteDir(mountDir);
      } catch {
        // Ignore cleanup errors
      }
    }
  }
}

export async function encodeM4aWithFfmpeg(
  audioBuffer: AudioBuffer,
  onProgress: (fraction: number) => void
): Promise<Blob> {
  const ffmpeg = await ensureFFmpeg();
  const sampleRate = audioBuffer.sampleRate;
  const left = audioBuffer.getChannelData(0);
  const right = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : left;
  const wavBytes = encodeWavBytes(left, right, sampleRate);

  const inName = `m4a_in_${Date.now()}.wav`;
  const outName = `m4a_out_${Date.now()}.m4a`;

  const onFFmpegProgress = ({ progress }: { progress: number }) => {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
    onProgress(clamped);
  };

  ffmpeg.on('progress', onFFmpegProgress);
  try {
    await ffmpeg.writeFile(inName, wavBytes);
    const exitCode = await ffmpeg.exec([
      '-i',
      inName,
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-movflags',
      '+faststart',
      outName,
    ]);

    if (exitCode !== 0) {
      throw new Error('M4A encode failed');
    }

    const outData = await ffmpeg.readFile(outName);
    if (!(outData instanceof Uint8Array) || outData.byteLength === 0) {
      throw new Error('Empty M4A output');
    }

    onProgress(1);
    const buf = outData.buffer.slice(
      outData.byteOffset,
      outData.byteOffset + outData.byteLength
    ) as ArrayBuffer;
    return new Blob([buf], { type: 'audio/mp4' });
  } finally {
    ffmpeg.off('progress', onFFmpegProgress);
    try {
      await ffmpeg.deleteFile(inName);
    } catch {
      // Ignore cleanup errors
    }
    try {
      await ffmpeg.deleteFile(outName);
    } catch {
      // Ignore cleanup errors
    }
  }
}
