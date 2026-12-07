import { FFmpeg, FFFSType } from '@ffmpeg/ffmpeg';
import { fetchFile } from '@ffmpeg/util';
import {
  buildExtractedAudioName,
  detectNoAudioFromLogs,
  encodeWavBytes,
  inspectMp4BufferForAudio,
  type AudioTrackProbeResult,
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

const WASM_CHUNK_COUNT = 4;
const NATIVE_FAST_PATH_MAX_BYTES = 120 * 1024 * 1024;
const NATIVE_EXTS = new Set(['mp4', 'mov', 'm4v', 'webm', 'ogv', 'ogg']);

let ffmpegInstance: FFmpeg | null = null;
let ffmpegLoadPromise: Promise<FFmpeg> | null = null;
let wasmBlobUrl: string | null = null;

async function buildChunkedWasmBlobUrl(): Promise<string> {
  if (wasmBlobUrl) return wasmBlobUrl;

  const chunkBuffers = await Promise.all(
    Array.from({ length: WASM_CHUNK_COUNT }, async (_, index) => {
      const response = await fetch(`/ffmpeg/ffmpeg-core.wasm.${index}`);
      if (!response.ok) {
        throw new Error(`Failed to fetch wasm chunk ${index}: ${response.status}`);
      }
      return response.arrayBuffer();
    })
  );

  const combinedBlob = new Blob(chunkBuffers, { type: 'application/wasm' });
  wasmBlobUrl = URL.createObjectURL(combinedBlob);
  return wasmBlobUrl;
}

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
    const coreURL = `${window.location.origin}/ffmpeg/ffmpeg-core.js`;
    const wasmURL = await buildChunkedWasmBlobUrl();

    await ffmpeg.load({
      coreURL,
      wasmURL,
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

async function probeVideoFileAudio(file: File): Promise<AudioTrackProbeResult> {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const isIsoBmff =
    file.type.includes('mp4') ||
    file.type.includes('quicktime') ||
    ext === 'mp4' ||
    ext === 'mov' ||
    ext === 'm4v';

  if (!isIsoBmff) return 'unknown';

  const sliceLimit = 4 * 1024 * 1024;
  if (file.size <= sliceLimit * 2) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    return inspectMp4BufferForAudio(bytes);
  }

  const head = new Uint8Array(await file.slice(0, sliceLimit).arrayBuffer());
  const headProbe = inspectMp4BufferForAudio(head);
  if (headProbe !== 'unknown') return headProbe;

  const tail = new Uint8Array(await file.slice(Math.max(0, file.size - sliceLimit)).arrayBuffer());
  return inspectMp4BufferForAudio(tail);
}

async function decodeWithBrowserFallback(
  file: File,
  ctx: AudioContext
): Promise<AudioBuffer> {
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

  const extMatch = file.name.match(/\.([a-z0-9]+)$/i);
  const ext = extMatch ? extMatch[1].toLowerCase() : 'mp4';

  // Fast probe for MP4/MOV silent videos before loading WASM or decoding
  try {
    const probe = await probeVideoFileAudio(file);
    if (probe === 'no-audio') {
      throw new VideoExtractionError(
        'NO_AUDIO_TRACK',
        'هذا الفيديو لا يحتوي على مسار صوتي.'
      );
    }
  } catch (err) {
    if (err instanceof VideoExtractionError) throw err;
  }

  // Fast Native Path for standard phone videos (MP4/MOV/WebM <= 120MB)
  if (file.size <= NATIVE_FAST_PATH_MAX_BYTES && NATIVE_EXTS.has(ext)) {
    try {
      onProgress(35, 'جارٍ استخراج الصوت من الفيديو...');
      const ab = await file.arrayBuffer();
      onProgress(70, 'جارٍ تجهيز الموجة الصوتية...');
      const audioBuffer = await ctx.decodeAudioData(ab);
      onProgress(100, 'تم استخراج الصوت بنجاح');
      return { audioBuffer, extractedName };
    } catch {
      // Fall through to FFmpeg WASM for codecs/containers browser couldn't decode natively
    }
  }

  let ffmpeg: FFmpeg;
  try {
    ffmpeg = await ensureFFmpeg(onProgress);
  } catch {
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
