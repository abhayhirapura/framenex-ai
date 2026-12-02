import { execFile, spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
export { alignMulticamAudio, type MulticamAudioAlignment } from './audioAlignment.js';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import {
  COLOR_PRESETS,
  getColorChannelGains,
  TimelineClip,
  TimelineClipSchema,
  TimelineDocument,
  ticksToMs,
  ticksToSeconds,
} from '@framenex/shared';
import { createDefaultTimeline, getCaptionTextRuns, getTimedCaption, getClipPositionPoints, getClipTransitionTicks, getTimelineDurationTicks, getVisualLayers } from '@framenex/timeline-engine';

const execFileAsync = promisify(execFile);

export interface MediaCapabilities {
  ffmpegPath: string;
  ffprobePath: string;
  ffmpegAvailable: boolean;
  ffprobeAvailable: boolean;
  hasVideoToolbox: boolean;
  hasLibx264: boolean;
  hasLibvpx: boolean;
  hasAssFilter: boolean;
  hasMacOSSay: boolean;
}

export interface ProbedMediaMetadata {
  durationMs: number;
  width: number;
  height: number;
  fps: number;
  videoCodec: string | null;
  audioCodec: string | null;
  sampleRate: number | null;
  channels: number | null;
  hasVideo: boolean;
  hasAudio: boolean;
  bitrate: number;
  formatName: string;
}

export interface SilenceInterval {
  startMs: number;
  endMs: number;
  durationMs: number;
}

export interface SceneCut {
  timestampMs: number;
  score: number;
}

export interface QACheckItem {
  name: string;
  passed: boolean;
  severity: 'info' | 'warning' | 'error';
  message: string;
}

export interface QAReport {
  passed: boolean;
  durationMs: number;
  width: number;
  height: number;
  hasVideo: boolean;
  hasAudio: boolean;
  blackFramesCount: number;
  maxVolumeDb: number | null;
  checks: QACheckItem[];
}

function getBinaries() {
  return {
    ffmpegPath: process.env.FFMPEG_PATH || 'ffmpeg',
    ffprobePath: process.env.FFPROBE_PATH || 'ffprobe',
  };
}

let cachedCaps: MediaCapabilities | null = null;

export async function detectMediaCapabilities(forceRefresh = false): Promise<MediaCapabilities> {
  if (cachedCaps && !forceRefresh) return cachedCaps;
  const { ffmpegPath, ffprobePath } = getBinaries();
  const caps: MediaCapabilities = {
    ffmpegPath,
    ffprobePath,
    ffmpegAvailable: false,
    ffprobeAvailable: false,
    hasVideoToolbox: false,
    hasLibx264: false,
    hasLibvpx: false,
    hasAssFilter: false,
    hasMacOSSay: false,
  };

  try {
    const { stdout } = await execFileAsync(ffmpegPath, ['-hide_banner', '-encoders'], { timeout: 20_000 });
    caps.ffmpegAvailable = true;
    caps.hasVideoToolbox = stdout.includes('h264_videotoolbox');
    caps.hasLibx264 = stdout.includes('libx264');
    caps.hasLibvpx = stdout.includes('libvpx');
  } catch {
    caps.ffmpegAvailable = false;
  }

  try {
    const { stdout } = await execFileAsync(ffmpegPath, ['-hide_banner', '-filters'], { timeout: 20_000 });
    caps.hasAssFilter = stdout.includes(' ass ') || stdout.includes('subtitles');
  } catch {
    caps.hasAssFilter = false;
  }

  try {
    await execFileAsync(ffprobePath, ['-version'], { timeout: 8000 });
    caps.ffprobeAvailable = true;
  } catch {
    caps.ffprobeAvailable = false;
  }

  try {
    await fs.access('/usr/bin/say');
    caps.hasMacOSSay = true;
  } catch {
    caps.hasMacOSSay = false;
  }

  cachedCaps = caps;
  return caps;
}

/**
 * Validates file magic bytes to reject spoofed non-media uploads before FFprobe runs.
 */
export async function inspectMagicBytes(filePath: string): Promise<{ valid: boolean; detectedFamily: string }> {
  const fh = await fs.open(filePath, 'r');
  try {
    const buf = Buffer.alloc(32);
    const { bytesRead } = await fh.read(buf, 0, 32, 0);
    if (bytesRead < 4) return { valid: false, detectedFamily: 'too_small' };

    // ISO Base Media (MP4 / MOV / M4A) -> 'ftyp' at offset 4
    if (bytesRead >= 8 && buf.subarray(4, 8).toString('ascii') === 'ftyp') {
      return { valid: true, detectedFamily: 'isobmff' };
    }
    // WebM / MKV (EBML)
    if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
      return { valid: true, detectedFamily: 'ebml' };
    }
    // WAV / AVI (RIFF)
    if (buf.subarray(0, 4).toString('ascii') === 'RIFF') {
      return { valid: true, detectedFamily: 'riff' };
    }
    // OGG
    if (buf.subarray(0, 4).toString('ascii') === 'OggS') {
      return { valid: true, detectedFamily: 'ogg' };
    }
    // MP3 (ID3 or frame sync 0xFF 0xFB / 0xF3 / 0xF2)
    if (
      buf.subarray(0, 3).toString('ascii') === 'ID3' ||
      (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)
    ) {
      return { valid: true, detectedFamily: 'mp3' };
    }
    // PNG
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      return { valid: true, detectedFamily: 'png' };
    }
    // JPEG
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return { valid: true, detectedFamily: 'jpeg' };
    }
    // WebP
    if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
      return { valid: true, detectedFamily: 'webp' };
    }
    // GIF
    if (buf.subarray(0, 3).toString('ascii') === 'GIF') {
      return { valid: true, detectedFamily: 'gif' };
    }
    // FLAC / AIFF
    if (buf.subarray(0, 4).toString('ascii') === 'fLaC' || buf.subarray(0, 4).toString('ascii') === 'FORM') {
      return { valid: true, detectedFamily: 'audio' };
    }

    return { valid: false, detectedFamily: 'unknown' };
  } finally {
    await fh.close();
  }
}

export async function probeMediaFile(filePath: string): Promise<ProbedMediaMetadata> {
  const { ffprobePath } = getBinaries();
  const { stdout } = await execFileAsync(
    ffprobePath,
    ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath],
    { timeout: 30_000, maxBuffer: 8 * 1024 * 1024 }
  );

  const data = JSON.parse(stdout) as {
    format?: { duration?: string; bit_rate?: string; format_name?: string };
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
      r_frame_rate?: string;
      avg_frame_rate?: string;
      sample_rate?: string;
      channels?: number;
    }>;
  };

  const streams = data.streams ?? [];
  const videoStream = streams.find((s) => s.codec_type === 'video' && s.codec_name !== 'mjpeg');
  const imageStream = streams.find((s) => s.codec_type === 'video');
  const audioStream = streams.find((s) => s.codec_type === 'audio');
  const primaryVisual = videoStream ?? imageStream;

  let fps = 30;
  const rateStr = primaryVisual?.avg_frame_rate || primaryVisual?.r_frame_rate;
  if (rateStr && rateStr.includes('/')) {
    const [num, den] = rateStr.split('/').map(Number);
    if (den > 0 && num > 0) fps = Math.round((num / den) * 100) / 100;
  }

  const durationSec = Number(data.format?.duration ?? 0);
  const durationMs = Number.isFinite(durationSec) && durationSec > 0 ? Math.round(durationSec * 1000) : 0;

  return {
    durationMs,
    width: primaryVisual?.width ?? 0,
    height: primaryVisual?.height ?? 0,
    fps: fps > 0 && fps <= 240 ? fps : 30,
    videoCodec: primaryVisual?.codec_name ?? null,
    audioCodec: audioStream?.codec_name ?? null,
    sampleRate: audioStream?.sample_rate ? Number(audioStream.sample_rate) : null,
    channels: audioStream?.channels ?? null,
    hasVideo: Boolean(videoStream),
    hasAudio: Boolean(audioStream),
    bitrate: Number(data.format?.bit_rate ?? 0) || 0,
    formatName: data.format?.format_name ?? 'unknown',
  };
}

export interface VisualSample {
  timestampMs: number;
  meanLuma: number;
  darkFraction: number;
  brightFraction: number;
  meanEdgeDifference: number;
}

export async function sampleVisualFrames(inputPath: string, durationMs: number, maxSamples = 8): Promise<VisualSample[]> {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return [];
  const count = Math.max(1, Math.min(8, Math.floor(maxSamples), Math.ceil(durationMs / 1500)));
  const side = 32;
  const pixels = side * side;
  const { ffmpegPath } = getBinaries();
  const samples: VisualSample[] = [];
  for (let index = 0; index < count; index++) {
    const timestampMs = Math.floor(durationMs * (index + 0.5) / count);
    const { stdout } = await execFileAsync(ffmpegPath, [
      '-nostdin', '-v', 'error', '-ss', (timestampMs / 1000).toFixed(3), '-i', inputPath,
      '-map', '0:v:0', '-frames:v', '1', '-vf', 'scale=32:32,format=gray',
      '-threads', '1', '-c:v', 'rawvideo', '-f', 'rawvideo', 'pipe:1',
    ], { encoding: 'buffer', timeout: 8000, maxBuffer: 1024 * 1024, shell: false });
    if (stdout.length !== pixels) continue;
    let luma = 0, dark = 0, bright = 0, edges = 0;
    for (let pixel = 0; pixel < pixels; pixel++) {
      const value = stdout[pixel];
      luma += value;
      if (value <= 32) dark++;
      if (value >= 224) bright++;
      if (pixel % side) edges += Math.abs(value - stdout[pixel - 1]);
      if (pixel >= side) edges += Math.abs(value - stdout[pixel - side]);
    }
    samples.push({
      timestampMs, meanLuma: luma / pixels, darkFraction: dark / pixels,
      brightFraction: bright / pixels, meanEdgeDifference: edges / (2 * side * (side - 1)),
    });
  }
  return samples;
}

export interface MotionPoint {
  timestampMs: number;
  x: number;
  y: number;
  similarity: number;
}

export function trackFramePatch(frames: Uint8Array[], width: number, height: number, centerX: number, centerY: number, stepMs: number): MotionPoint[] {
  if (frames.length === 0 || width < 20 || height < 20 || frames.some((frame) => frame.length !== width * height)) return [];
  const radius = 4;
  let x = Math.max(radius, Math.min(width - radius - 1, Math.round(centerX * (width - 1))));
  let y = Math.max(radius, Math.min(height - radius - 1, Math.round(centerY * (height - 1))));
  const patch = (frame: Uint8Array, cx: number, cy: number) => {
    const values: number[] = [];
    for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
      values.push(frame[(cy + dy) * width + cx + dx]);
    }
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    const centered = values.map((value) => value - mean);
    const norm = Math.hypot(...centered);
    return norm < 35 ? null : centered.map((value) => value / norm);
  };
  const template = patch(frames[0], x, y);
  if (!template) return [];
  const point = (index: number, similarity: number) => ({
    timestampMs: index * stepMs, x: x / (width - 1), y: y / (height - 1), similarity,
  });
  const result = [point(0, 1)];
  for (let index = 1; index < frames.length; index++) {
    let best = { x, y, score: -1, distance: Infinity };
    for (let cy = Math.max(radius, y - 8); cy <= Math.min(height - radius - 1, y + 8); cy++) {
      for (let cx = Math.max(radius, x - 8); cx <= Math.min(width - radius - 1, x + 8); cx++) {
        const candidate = patch(frames[index], cx, cy);
        if (!candidate) continue;
        const score = candidate.reduce((sum, value, i) => sum + value * template[i], 0);
        const distance = Math.abs(cx - x) + Math.abs(cy - y);
        if (score > best.score + 1e-9 || (Math.abs(score - best.score) <= 1e-9 && distance < best.distance)) {
          best = { x: cx, y: cy, score, distance };
        }
      }
    }
    if (best.score < 0.78) break;
    ({ x, y } = best);
    result.push(point(index, Math.min(1, best.score)));
  }
  return result;
}

export async function trackVideoPatch(file: string, options: { startMs: number; durationMs: number; x: number; y: number }) {
  const { startMs, durationMs, x, y } = options;
  if (![startMs, durationMs, x, y].every(Number.isFinite) ||
      startMs < 0 || durationMs < 500 || durationMs > 10000 || x < 0 || x > 1 || y < 0 || y > 1) {
    throw new RangeError('Invalid motion tracking range');
  }
  const width = 96, height = 54, stepMs = 250;
  const { ffmpegPath } = getBinaries();
  const { stdout } = await execFileAsync(ffmpegPath, [
    '-nostdin', '-v', 'error', '-ss', (startMs / 1000).toFixed(3), '-i', file,
    '-map', '0:v:0', '-t', (durationMs / 1000).toFixed(3), '-frames:v', String(Math.ceil(durationMs / stepMs)),
    '-vf', `fps=4,scale=${width}:${height},format=gray`, '-threads', '1',
    '-c:v', 'rawvideo', '-f', 'rawvideo', 'pipe:1',
  ], { encoding: 'buffer', timeout: 20_000, maxBuffer: 512 * 1024, shell: false });
  const pixels = width * height;
  const frames = Array.from({ length: Math.floor(stdout.length / pixels) }, (_, i) => stdout.subarray(i * pixels, (i + 1) * pixels));
  return trackFramePatch(frames, width, height, x, y, stepMs).map((point) => ({ ...point, timestampMs: point.timestampMs + startMs }));
}

export async function extractIndexFrame(inputPath: string, timestampMs: number): Promise<Buffer> {
  if (!Number.isFinite(timestampMs) || timestampMs < 0) throw new RangeError('Invalid frame timestamp');
  const { ffmpegPath } = getBinaries();
  const { stdout } = await execFileAsync(ffmpegPath, [
    '-nostdin', '-v', 'error', '-ss', (timestampMs / 1000).toFixed(3), '-i', inputPath,
    '-map', '0:v:0', '-frames:v', '1', '-vf', 'scale=384:384:force_original_aspect_ratio=decrease',
    '-threads', '1', '-c:v', 'mjpeg', '-f', 'image2pipe', 'pipe:1',
  ], { encoding: 'buffer', timeout: 8000, maxBuffer: 1024 * 1024, shell: false });
  if (stdout.length < 3 || stdout[0] !== 0xff || stdout[1] !== 0xd8) throw new Error('Frame not available');
  return stdout;
}

export async function extractWhisperAudio(inputPath: string, outputPath: string,
  options: { startMs?: number; durationMs?: number; signal?: AbortSignal } = {},
): Promise<void> {
  const { ffmpegPath } = getBinaries();
  await execFileAsync(ffmpegPath, [
    '-nostdin', '-v', 'error', '-y',
    ...(options.startMs ? ['-ss', (options.startMs / 1000).toFixed(3)] : []),
    '-i', inputPath, '-map', '0:a:0',
    ...(options.durationMs ? ['-t', (options.durationMs / 1000).toFixed(3)] : []),
    '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', '-f', 'wav', outputPath,
  ], { timeout: 60_000, maxBuffer: 1024 * 1024, signal: options.signal, shell: false });
}

export async function generateThumbnail(
  inputPath: string,
  outputPath: string,
  timestampSeconds = 0.5
): Promise<void> {
  const { ffmpegPath } = getBinaries();
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await execFileAsync(
    ffmpegPath,
    [
      '-y',
      '-ss',
      String(Math.max(0, timestampSeconds)),
      '-i',
      inputPath,
      '-vframes',
      '1',
      '-vf',
      'scale=640:-2',
      '-q:v',
      '4',
      outputPath,
    ],
    { timeout: 30_000 }
  );
}

export async function generateProxyVideo(
  inputPath: string,
  outputPath: string,
  durationMs: number,
  onProgress?: (pct: number) => void
): Promise<void> {
  const caps = await detectMediaCapabilities();
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  const useVT = (process.env.VIDEO_ENCODER ?? 'auto') !== 'libx264' && caps.hasVideoToolbox;
  const args = [
    '-y',
    '-i',
    inputPath,
    '-vf',
    'scale=-2:540',
    '-c:v',
    useVT ? 'h264_videotoolbox' : 'libx264',
    ...(useVT ? ['-b:v', '1400k'] : ['-preset', 'ultrafast', '-crf', '28']),
    '-c:a',
    'aac',
    '-b:a',
    '96k',
    '-movflags',
    '+faststart',
    '-progress',
    'pipe:1',
    outputPath,
  ];

  await runFFmpegWithProgress(caps.ffmpegPath, args, durationMs, onProgress);
}

export async function generateWaveformPeaks(inputPath: string, sampleCount = 120): Promise<number[]> {
  const { ffmpegPath } = getBinaries();
  return new Promise((resolve) => {
    const proc = spawn(
      ffmpegPath,
      ['-i', inputPath, '-ac', '1', '-ar', '4000', '-f', 's16le', '-vn', 'pipe:1'],
      { shell: false }
    );
    const chunks: Buffer[] = [];
    proc.stdout.on('data', (d: Buffer) => chunks.push(d));
    proc.on('close', (code) => {
      if (code !== 0 || chunks.length === 0) {
        resolve(Array.from({ length: sampleCount }, () => 0.15));
        return;
      }
      const raw = Buffer.concat(chunks);
      const totalSamples = Math.floor(raw.length / 2);
      if (totalSamples === 0) {
        resolve(Array.from({ length: sampleCount }, () => 0.1));
        return;
      }
      const bucketSize = Math.max(1, Math.floor(totalSamples / sampleCount));
      const peaks: number[] = [];
      for (let i = 0; i < sampleCount; i++) {
        const start = i * bucketSize;
        const end = Math.min(totalSamples, start + bucketSize);
        let maxAbs = 0;
        for (let j = start; j < end; j++) {
          const val = Math.abs(raw.readInt16LE(j * 2)) / 32768;
          if (val > maxAbs) maxAbs = val;
        }
        peaks.push(Math.round(maxAbs * 1000) / 1000);
      }
      resolve(peaks);
    });
    proc.on('error', () => resolve(Array.from({ length: sampleCount }, () => 0.1)));
  });
}

export async function detectSilences(
  inputPath: string,
  noiseDb = -32,
  minDurationSec = 0.55,
  options: { requireDecodableAudio?: boolean } = {},
): Promise<SilenceInterval[]> {
  const { ffmpegPath } = getBinaries();
  const { stderr } = await execFileAsync(
    ffmpegPath,
    [
      '-i',
      inputPath,
      ...(options.requireDecodableAudio ? ['-map', '0:a:0'] : []),
      '-af',
      `silencedetect=noise=${noiseDb}dB:d=${minDurationSec}`,
      '-f',
      'null',
      '-',
    ],
    { timeout: 120_000, maxBuffer: 8 * 1024 * 1024 }
  ).catch((err: { stderr?: string }) => {
    if (options.requireDecodableAudio) throw err;
    return { stdout: '', stderr: err.stderr ?? '' };
  });

  const silences: SilenceInterval[] = [];
  let currentStart: number | null = null;
  for (const line of stderr.split('\n')) {
    const startMatch = line.match(/silence_start:\s*([\d.]+)/);
    if (startMatch) {
      currentStart = parseFloat(startMatch[1]);
    }
    const endMatch = line.match(/silence_end:\s*([\d.]+)\s*\|\s*silence_duration:\s*([\d.]+)/);
    if (endMatch && currentStart !== null) {
      const endSec = parseFloat(endMatch[1]);
      const durSec = parseFloat(endMatch[2]);
      silences.push({
        startMs: Math.round(currentStart * 1000),
        endMs: Math.round(endSec * 1000),
        durationMs: Math.round(durSec * 1000),
      });
      currentStart = null;
    }
  }
  return silences;
}

export async function detectScenes(inputPath: string, threshold = 0.35): Promise<SceneCut[]> {
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) throw new Error('Invalid scene threshold');
  const { ffmpegPath } = getBinaries();
  const { stderr } = await execFileAsync(
    ffmpegPath,
    [
      '-i',
      inputPath,
      '-vf',
      `select='gt(scene,${threshold})',metadata=mode=print:key=lavfi.scene_score`,
      '-an',
      '-f',
      'null',
      '-',
    ],
    { timeout: 120_000, maxBuffer: 8 * 1024 * 1024 }
  ).catch((err: { stderr?: string }) => ({ stdout: '', stderr: err.stderr ?? '' }));

  const scenes: SceneCut[] = [];
  let timestampMs: number | undefined;
  for (const line of stderr.split('\n')) {
    if (!line.includes('Parsed_metadata_')) continue;
    const timestamp = line.match(/\bpts_time:([\d.]+)(?:\s|$)/)?.[1];
    if (timestamp !== undefined) timestampMs = Math.round(Number(timestamp) * 1000);
    const score = line.match(/\blavfi\.scene_score=([\d.]+)(?:\s|$)/)?.[1];
    if (score === undefined || timestampMs === undefined) continue;
    if (Number.isFinite(timestampMs) && Number(score) >= threshold && Number(score) <= 1) {
      scenes.push({ timestampMs, score: Number(score) });
    }
    timestampMs = undefined;
  }
  return scenes;
}

/**
 * Generates real spoken narration locally on macOS using `/usr/bin/say` and converts to WAV via FFmpeg.
 */
export async function generateMacOSTTS(
  text: string,
  outputWavPath: string,
  voice = 'Samantha',
  rateWpm = 175
): Promise<{ durationMs: number }> {
  const caps = await detectMediaCapabilities();
  if (!caps.hasMacOSSay) {
    throw new Error('macOS say binary is not available on this host');
  }
  await fs.mkdir(path.dirname(outputWavPath), { recursive: true });
  const aiffPath = `${outputWavPath}.aiff`;
  try {
    await execFileAsync('/usr/bin/say', ['-v', voice, '-r', String(rateWpm), '-o', aiffPath, text], {
      timeout: 60_000,
    });
    await execFileAsync(
      caps.ffmpegPath,
      ['-y', '-i', aiffPath, '-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le', outputWavPath],
      { timeout: 30_000 }
    );
    const meta = await probeMediaFile(outputWavPath);
    return { durationMs: meta.durationMs };
  } finally {
    await fs.rm(aiffPath, { force: true }).catch(() => undefined);
  }
}

export async function generateEspeakTTS(text: string, outputWavPath: string, voice: 'en' | 'hi') {
  const scratch = await fs.mkdtemp(path.join(path.dirname(outputWavPath), 'espeak-'));
  try {
    const scriptPath = path.join(scratch, 'script.txt');
    await fs.writeFile(scriptPath, text, { mode: 0o600 });
    await execFileAsync(process.env.ESPEAK_NG_PATH || 'espeak-ng', ['-v', voice, '-f', scriptPath, '-w', outputWavPath], { timeout: 30_000, shell: false });
  } finally {
    await fs.rm(scratch, { recursive: true, force: true });
  }
}

/**
 * Generates a gentle ambient harmonic audio bed using FFmpeg audio synthesis (zero external assets required).
 */
export async function generateAmbientMusicBed(
  outputWavPath: string,
  durationSeconds: number,
  mood: 'cinematic' | 'motivational' | 'upbeat' | 'ambient' | 'corporate' = 'cinematic'
): Promise<void> {
  const { ffmpegPath } = getBinaries();
  await fs.mkdir(path.dirname(outputWavPath), { recursive: true });
  const freqMap = {
    cinematic: [110, 164.81, 220],
    motivational: [130.81, 196, 261.63],
    upbeat: [146.83, 220, 293.66],
    ambient: [98, 146.83, 196],
    corporate: [130.81, 164.81, 196],
  };
  const [f1, f2, f3] = freqMap[mood];
  const dur = Math.max(2, Math.min(300, durationSeconds));
  const filter = `sine=frequency=${f1}:duration=${dur}[s1];sine=frequency=${f2}:duration=${dur}[s2];sine=frequency=${f3}:duration=${dur}[s3];[s1][s2][s3]amix=inputs=3:weights=0.5 0.3 0.2,lowpass=f=480,afade=t=in:st=0:d=1.2,afade=t=out:st=${Math.max(0, dur - 1.5)}:d=1.5,volume=0.35[out]`;

  await execFileAsync(
    ffmpegPath,
    ['-y', '-filter_complex', filter, '-map', '[out]', '-ar', '44100', '-ac', '2', outputWavPath],
    { timeout: 60_000 }
  );
}

function hexToAssColor(hex: string, alpha = '00'): string {
  const clean = hex.replace('#', '').slice(0, 6).padEnd(6, 'F');
  const r = clean.slice(0, 2);
  const g = clean.slice(2, 4);
  const b = clean.slice(4, 6);
  return `&H${alpha}${b}${g}${r}`.toUpperCase();
}

function assFontName(value: string) {
  return value.replace(/[\\{},\r\n]/g, '').trim() || 'Arial';
}

function formatAssTime(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const h = Math.floor(safe / 3600000);
  const m = Math.floor((safe % 3600000) / 60000);
  const s = Math.floor((safe % 60000) / 1000);
  const cs = Math.floor((safe % 1000) / 10);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function clipPositionExpression(clip: TimelineClip, axis: 'x' | 'y' | 'opacity' | 'volume' | 'rotation' | 'scale', factor: number, localTime = false) {
  const points = getClipPositionPoints(clip, axis);
  const format = (value: number) => value.toFixed(6);
  let expression = format(points.at(-1)!.value * factor);
  const time = localTime && axis === 'opacity' ? 'T' : 't';
  const origin = localTime ? 0 : clip.timelineStartTicks;
  for (let index = points.length - 2; index >= 0; index--) {
    const a = points[index];
    const b = points[index + 1];
    const start = ticksToSeconds(origin + a.offsetTicks);
    const end = ticksToSeconds(origin + b.offsetTicks);
    const progress = `clip((${time}-${format(start)})/${format(end - start)},0,1)`;
    const weight = b.easing === 'ease_in' ? `pow(${progress},2)` :
      b.easing === 'ease_out' ? `(${progress}*(2-${progress}))` :
      b.easing === 'ease_in_out' ? `(pow(${progress},2)*(3-2*${progress}))` : progress;
    expression = `if(lt(${time},${format(end)}),${format(a.value * factor)}+(${format((b.value - a.value) * factor)})*${weight},${expression})`;
  }
  return expression;
}

export function buildAssSubtitles(timeline: TimelineDocument): string {
  const cs = timeline.captionStyle;
  const alignment = cs.position === 'top' ? 8 : cs.position === 'center' ? 5 : 2;
  const primaryColor = hexToAssColor(cs.color, '00');
  const highlightColor = hexToAssColor(cs.highlightColor, '00');

  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${timeline.width}
PlayResY: ${timeline.height}
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Caption,${assFontName(cs.fontFamily)},${cs.fontSize || 44},${primaryColor},${highlightColor},&H00000000,&H80000000,-1,0,0,0,100,100,0,0,3,2,1,${alignment},48,48,54,1
Style: TitleOverlay,Arial,54,&H00FFFFFF,&H0000FFFF,&H00000000,&H70000000,-1,0,0,0,100,100,0,0,1,3,1,5,48,48,60,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const visibleTracks = new Set(timeline.tracks.filter((t) => t.visible).map((t) => t.id));
  const events: string[] = [];

  for (const clip of timeline.clips) {
    if (!visibleTracks.has(clip.trackId)) continue;
    if ((clip.kind === 'caption' || clip.kind === 'text') && clip.textOverlay?.text) {
      const startMs = ticksToMs(clip.timelineStartTicks);
      const endMs = ticksToMs(clip.timelineStartTicks + clip.durationTicks);
      const styleName = clip.kind === 'caption' ? 'Caption' : 'TitleOverlay';
      const overlay = clip.textOverlay;
      const escape = (text: string) => (cs.uppercase && clip.kind === 'caption' ? text.toUpperCase() : text)
        .replace(/\\/g, '＼').replace(/\r?\n/g, '\\N').replace(/[{}]/g, '');
      const anchor = overlay.position === 'top' ? 8 : overlay.position === 'center' ? 5 : 2;
      const milliseconds = Math.max(0, endMs - startMs);
      const fade = Math.min(180, Math.floor(milliseconds / 3));
      const animation = overlay.animation === 'fade' && fade > 0 ? `\\fad(${fade},${fade})` :
        overlay.animation === 'pop' && fade > 0 ? `\\fscx82\\fscy82\\t(0,${fade},\\fscx100\\fscy100)` : '';
      const overrides = `{\\an${anchor}\\fn${assFontName(overlay.fontFamily)}\\fs${Math.round(overlay.fontSize)}\\b${overlay.bold ? 1 : 0}\\c${hexToAssColor(overlay.color, '00')}&${animation}}`;
      const timed = getTimedCaption(clip, cs.mode);
      if (timed) {
        const boundaries = [...new Set([clip.timelineStartTicks, clip.timelineStartTicks + clip.durationTicks,
          ...timed.spans.flatMap(({ startTicks, endTicks }) => timed.cumulative ? [startTicks] : [startTicks, endTicks])])]
          .sort((a, b) => a - b);
        for (let index = 0; index < boundaries.length - 1; index++) {
          const from = formatAssTime(ticksToMs(boundaries[index]));
          const to = formatAssTime(ticksToMs(boundaries[index + 1]));
          if (from === to) continue;
          const text = getCaptionTextRuns(timed, boundaries[index]).map((run) =>
            `{\\c${hexToAssColor(run.highlighted ? overlay.highlightColor : overlay.color, '00')}&}${escape(run.text)}`).join('');
          events.push(`Dialogue: 0,${from},${to},${styleName},,0,0,0,,${overrides}${text}`);
        }
        continue;
      }
      events.push(
        `Dialogue: 0,${formatAssTime(startMs)},${formatAssTime(endMs)},${styleName},,0,0,0,,${overrides}${escape(overlay.text)}`
      );
    }
  }

  return header + events.join('\n') + '\n';
}

function localOnnxForeground() {
  const { FOREGROUND_ONNX_PYTHON: python, FOREGROUND_ONNX_SCRIPT: script, FOREGROUND_ONNX_MODEL: model } = process.env;
  return python && script && model ? { python, script, model } : null;
}

export async function renderForegroundVideo(inputPath: string, options: {
  timestampMs: number; durationMs: number; outputPath: string; workDir: string; signal?: AbortSignal;
  quality?: 'fast' | 'balanced' | 'detail'; onProgress?: (fraction: number) => void;
}) {
  const backend = localOnnxForeground();
  if (!backend) throw new Error('Local ONNX foreground segmentation is unavailable on this worker');
  if (options.durationMs < 250 || options.durationMs > 60_000) throw new Error('Choose a video interval of 0.25–60 seconds');
  const { ffmpegPath } = await detectMediaCapabilities();
  const input = await probeMediaFile(inputPath);
  if (!input.hasVideo || !input.width || !input.height) throw new Error('Source has no video frames');
  const { fps, maxEdge, crf } = {
    fast: { fps: 15, maxEdge: 480, crf: 28 }, balanced: { fps: 24, maxEdge: 720, crf: 22 },
    detail: { fps: 30, maxEdge: 1080, crf: 17 },
  }[options.quality ?? 'balanced'];
  const scale = Math.min(1, maxEdge / Math.max(input.width, input.height));
  const width = Math.max(2, Math.floor(input.width * scale / 2) * 2);
  const height = Math.max(2, Math.floor(input.height * scale / 2) * 2);
  const count = Math.max(1, Math.round(options.durationMs * fps / 1000));
  await fs.mkdir(path.dirname(options.outputPath), { recursive: true });
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15 * 60_000), ...(options.signal ? [options.signal] : [])]);
  signal.throwIfAborted();
  const decode = spawn(ffmpegPath, ['-v', 'error', '-ss', (options.timestampMs / 1000).toFixed(3), '-i', inputPath,
    '-an', '-vf', `fps=${fps},format=rgba,scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black@0`,
    '-frames:v', String(count), '-threads', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'], { signal, shell: false });
  const infer = spawn(backend.python, [backend.script, backend.model, '-', '-', '--raw', String(width), String(height), String(count)], { signal, shell: false });
  const encode = spawn(ffmpegPath, ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`,
    '-framerate', String(fps), '-i', 'pipe:0', '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-crf', String(crf),
    '-threads', '2', '-b:v', '0', '-an', options.outputPath], { signal, shell: false });
  function monitor(child: ReturnType<typeof spawn>, stage: string) {
    return new Promise<void>((resolve, reject) => {
      let tail = '';
      child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
        tail = (tail + chunk).slice(-2048);
        if (stage === 'Inference') {
          const frame = [...tail.matchAll(/frame:(\d+)\r?\n/g)].at(-1);
          if (frame) options.onProgress?.(Math.min(1, Number(frame[1]) / count));
        }
      });
      child.once('error', reject);
      child.once('close', (code) => code === 0 ? resolve() : reject(new Error(`${stage} failed: ${tail.trim()}`)));
    });
  }
  const stages = [monitor(decode, 'Decode'), monitor(infer, 'Inference'), monitor(encode, 'Encode')];
  try {
    await Promise.all([...stages, pipeline(decode.stdout, infer.stdin), pipeline(infer.stdout, encode.stdin)]);
  } catch (error) {
    controller.abort();
    await Promise.allSettled(stages);
    throw error;
  }
  const { stdout: alpha } = await execFileAsync(ffmpegPath, ['-v', 'error', '-c:v', 'libvpx-vp9', '-i', options.outputPath,
    '-vf', 'fps=4,alphaextract,scale=32:32', '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1'],
    { timeout: 15_000, signal: options.signal, encoding: 'buffer', shell: false });
  if (!alpha.some((value) => value < 32) || !alpha.some((value) => value > 223)) throw new Error('Cutout video has no usable foreground and background alpha');
  const info = await probeMediaFile(options.outputPath);
  if (!info.hasVideo || Math.abs(info.durationMs - options.durationMs) > 85) throw new Error('Cutout video has unexpected duration');
  return info;
}

export async function renderForegroundCutout(inputPath: string, options: {
  timestampMs: number; outputPath: string; workDir: string; signal?: AbortSignal;
}) {
  const binary = process.env.FOREGROUND_VISION_BIN;
  const backend = localOnnxForeground();
  if (!backend && !binary) throw new Error('Local foreground segmentation is unavailable on this worker');
  const caps = await detectMediaCapabilities();
  const frame = path.join(options.workDir, 'foreground-source.png');
  await fs.mkdir(path.dirname(options.outputPath), { recursive: true });
  await execFileAsync(caps.ffmpegPath, ['-y', '-ss', (options.timestampMs / 1000).toFixed(3), '-i', inputPath,
    '-frames:v', '1', '-vf', "scale=w='min(iw,2048)':h='min(ih,2048)':force_original_aspect_ratio=decrease",
    '-pix_fmt', 'rgba', '-threads', '1', frame], { timeout: 30_000, signal: options.signal, shell: false });
  try {
    if (backend) {
      await execFileAsync(backend.python, [backend.script, backend.model, frame, options.outputPath],
        { timeout: 60_000, signal: options.signal, shell: false });
    } else if (binary) {
      await execFileAsync(binary, [frame, options.outputPath], { timeout: 60_000, signal: options.signal, shell: false });
    }
  } catch {
    throw new Error('Foreground extraction failed or no subject was detected');
  }
  const output = await probeMediaFile(options.outputPath);
  const { stdout: alpha } = await execFileAsync(caps.ffmpegPath, ['-v', 'error', '-i', options.outputPath,
    '-frames:v', '1', '-vf', 'alphaextract,scale=64:64', '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1'],
    { timeout: 15_000, signal: options.signal, encoding: 'buffer', shell: false });
  if (alpha.length !== 4096 || !alpha.some((value) => value < 32) || !alpha.some((value) => value > 223)) {
    throw new Error('The foreground output has no usable subject and transparent background');
  }
  return output;
}

export async function renderThumbnailImage(source: string, options: {
  timestampMs: number; title: string; color: string; template: 'center' | 'lower_third';
  format: 'png' | 'jpeg'; outputPath: string; workDir: string;
}) {
  const { ffmpegPath } = getBinaries();
  const filters = ['scale=1280:720:force_original_aspect_ratio=increase', 'crop=1280:720', 'setsar=1', 'setpts=PTS-STARTPTS'];
  if (options.title.trim()) {
    if (!(await detectMediaCapabilities()).hasAssFilter) throw new Error('This FFmpeg build cannot render text on thumbnails');
    const timeline = { ...createDefaultTimeline(), width: 1280, height: 720 };
    timeline.clips.push(TimelineClipSchema.parse({
      id: 'title', trackId: 'track-text', kind: 'text', label: 'Thumbnail title',
      timelineStartTicks: 0, durationTicks: 30000,
      textOverlay: { text: options.title, color: options.color, fontFamily: 'Arial',
        fontSize: options.template === 'center' ? 72 : 58,
        position: options.template === 'center' ? 'center' : 'bottom' },
    }));
    await fs.mkdir(options.workDir, { recursive: true });
    const subtitlePath = path.join(options.workDir, 'thumbnail.ass');
    await fs.writeFile(subtitlePath, buildAssSubtitles(timeline), 'utf8');
    const escaped = subtitlePath.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'");
    filters.push("ass='" + escaped + "'");
  }
  await fs.mkdir(path.dirname(options.outputPath), { recursive: true });
  await execFileAsync(ffmpegPath, [
    '-nostdin', '-v', 'error', '-n', '-ss', (options.timestampMs / 1000).toFixed(3), '-i', source,
    '-map', '0:v:0', '-vf', filters.join(','), '-frames:v', '1',
    '-c:v', options.format === 'png' ? 'png' : 'mjpeg',
    ...(options.format === 'jpeg' ? ['-q:v', '2'] : []),
    '-threads', '1', '-f', 'image2', options.outputPath,
  ], { timeout: 20000, maxBuffer: 1024 * 1024, shell: false });
  const checked = await probeMediaFile(options.outputPath);
  if (checked.width !== 1280 || checked.height !== 720) throw new Error('Thumbnail output dimensions are invalid');
}

export interface RenderTimelineOptions {
  outputPath: string;
  format: 'mp4' | 'webm' | 'mp3' | 'wav' | 'gif';
  width: number;
  height: number;
  fps: number;
  burnCaptions: boolean;
  workDir: string;
  signal?: AbortSignal;
}

export async function renderTimeline(
  timeline: TimelineDocument,
  assetFileMap: Map<string, { path: string; hasAudio: boolean; hasVideo: boolean; vp9Alpha?: boolean }>,
  options: RenderTimelineOptions,
  onProgress?: (pct: number, stage: string) => void
): Promise<{ outputPath: string; encoderUsed: string; durationMs: number }> {
  const caps = await detectMediaCapabilities();
  if (!caps.ffmpegAvailable) {
    throw new Error('FFmpeg binary not found on host');
  }

  const totalTicks = getTimelineDurationTicks(timeline);
  if (totalTicks <= 0) {
    throw new Error('Timeline is empty — nothing to render');
  }
  const totalSec = ticksToSeconds(totalTicks);
  const totalMs = Math.round(totalSec * 1000);

  await fs.mkdir(path.dirname(options.outputPath), { recursive: true });
  await fs.mkdir(options.workDir, { recursive: true });

  const trackMap = new Map(timeline.tracks.map((t) => [t.id, t]));
  const anySolo = timeline.tracks.some((t) => t.solo);

  // Audio-only fast path
  const isAudioOnly = options.format === 'mp3' || options.format === 'wav';

  const visualClips = getVisualLayers(timeline);

  // Audio-producing clips
  const audioClips = timeline.clips.filter((c) => {
    const tr = trackMap.get(c.trackId);
    if (!tr || tr.muted) return false;
    if (anySolo && !tr.solo) return false;
    if (c.audio.muted || !getClipPositionPoints(c, 'volume').some((point) => point.value > 0)) return false;
    if (c.kind === 'audio') return true;
    if (c.kind === 'video' && c.mediaAssetId) {
      return assetFileMap.get(c.mediaAssetId)?.hasAudio ?? false;
    }
    return false;
  });

  const args: string[] = ['-y'];
  const filterParts: string[] = [];
  let inputIdx = 0;

  // Map unique file inputs
  const fileInputIdx = new Map<string, number>();
  const ensureInput = (filePath: string, vp9Alpha = false): number => {
    if (fileInputIdx.has(filePath)) return fileInputIdx.get(filePath)!;
    if (vp9Alpha) args.push('-c:v', 'libvpx-vp9');
    args.push('-i', filePath);
    const idx = inputIdx++;
    fileInputIdx.set(filePath, idx);
    return idx;
  };

  // Pre-register all referenced files
  for (const clip of [...visualClips, ...audioClips]) {
    if (clip.mediaAssetId) {
      const info = assetFileMap.get(clip.mediaAssetId);
      if (info) ensureInput(info.path, info.vp9Alpha);
    }
  }

  let videoOutLabel = '';
  if (!isAudioOnly) {
    // Base black canvas for exact timeline duration
    filterParts.push(
      `color=c=#09090B:s=${options.width}x${options.height}:r=${options.fps}:d=${totalSec.toFixed(3)}[base0]`
    );
    let currentBase = 'base0';
    let vCounter = 0;

    for (const clip of visualClips) {
      const durSec = Math.max(0.05, ticksToSeconds(clip.durationTicks));
      const startSec = ticksToSeconds(clip.timelineStartTicks);
      const srcStartSec = ticksToSeconds(clip.sourceStartTicks);
      const speed = clip.speed || 1;
      const label = `vclip${vCounter}`;
      const overlaidLabel = `vcomp${vCounter}`;
      vCounter++;

      const preset = COLOR_PRESETS[clip.colorGrade.preset] ?? COLOR_PRESETS.none;
      const brightness = Math.max(-0.5, Math.min(0.5, preset.brightness + clip.colorGrade.brightness));
      const contrast = Math.max(0.2, Math.min(2.5, preset.contrast * clip.colorGrade.contrast));
      const saturation = Math.max(0, Math.min(3, preset.saturation * clip.colorGrade.saturation));

      let chain = '';
      const even = (value: number) => Math.max(2, Math.ceil(value / 2) * 2);
      const scalePoints = getClipPositionPoints(clip, 'scale');
      const baseScale = scalePoints.length > 1 ? 1 : scalePoints[0].value;
      const scaleW = even(options.width * baseScale);
      const scaleH = even(options.height * baseScale);
      if (clip.kind === 'procedural') {
        const bg = (clip.proceduralBgColor ?? '#1E1B4B').replace('#', '0x');
        chain = `color=c=${bg}:s=${scaleW}x${scaleH}:r=${options.fps}:d=${durSec.toFixed(3)},format=yuv420p`;
      } else {
        const info = clip.mediaAssetId ? assetFileMap.get(clip.mediaAssetId) : undefined;
        if (!info) continue;
        const idx = ensureInput(info.path);

        if (clip.kind === 'image') {
          chain = `[${idx}:v]loop=loop=-1:size=1:start=0,trim=duration=${durSec.toFixed(3)},fps=${options.fps}`;
        } else {
          const srcDur = durSec * speed;
          chain = `[${idx}:v]trim=start=${srcStartSec.toFixed(3)}:duration=${srcDur.toFixed(3)},setpts=(PTS-STARTPTS)/${speed.toFixed(4)},fps=${options.fps}`;
        }

        chain += `,scale=${scaleW}:${scaleH}:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1`;
      }

      if (clip.chromaKey) {
        const { color, similarity, blend } = clip.chromaKey;
        if (!/^#[a-fA-F0-9]{6}$/.test(color) || !Number.isFinite(similarity) || !Number.isFinite(blend)) {
          throw new Error('Invalid chroma key settings');
        }
        chain += `,format=yuva420p,chromakey=0x${color.slice(1)}:${similarity.toFixed(4)}:${blend.toFixed(4)}`;
      }
      if (brightness !== 0 || contrast !== 1 || saturation !== 1) {
        chain += `,eq=brightness=${brightness.toFixed(3)}:contrast=${contrast.toFixed(3)}:saturation=${saturation.toFixed(3)}`;
      }
      const gains = getColorChannelGains(clip.colorGrade);
      const vignette = Math.max(0, Math.min(1, clip.colorGrade.vignette ?? 0));
      if (gains.red !== 1 || gains.green !== 1 || gains.blue !== 1) {
        chain += `,format=rgba,colorchannelmixer=rr=${gains.red.toFixed(6)}:gg=${gains.green.toFixed(6)}:bb=${gains.blue.toFixed(6)}`;
      }
      if (vignette) chain += `,vignette=angle=${(0.15 + vignette * 0.85).toFixed(4)}`;
      const fadeIn = ticksToSeconds(getClipTransitionTicks(clip, 'in'));
      const fadeOut = ticksToSeconds(getClipTransitionTicks(clip, 'out'));
      if (fadeIn > 0 && clip.transitionIn.type === 'fade_black') chain += `,fade=t=in:st=0:d=${fadeIn.toFixed(4)}`;
      if (fadeOut > 0 && clip.transitionOut.type === 'fade_black') {
        chain += `,fade=t=out:st=${(durSec - fadeOut).toFixed(4)}:d=${fadeOut.toFixed(4)}`;
      }
      chain += ',format=yuva420p';
      if (clip.ellipseMask) {
        const { x, y, radiusX, radiusY, feather } = clip.ellipseMask;
        const distance = `hypot((X/W-${x})/${radiusX},(Y/H-${y})/${radiusY})`;
        const alpha = feather > 0 ? `clip((1-${distance})/${feather},0,1)` : `lte(${distance},1)`;
        chain += `,geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':a='alpha(X,Y)*${alpha}'`;
      }
      const rotationPoints = getClipPositionPoints(clip, 'rotation');
      if (rotationPoints.length > 1) {
        const angle = clipPositionExpression(clip, 'rotation', Math.PI / 180, true);
        chain += `,rotate=a='${angle}':ow='ceil(hypot(iw,ih)/2)*2':oh='ceil(hypot(iw,ih)/2)*2':c=black@0`;
      } else if (rotationPoints[0].value) {
        const radians = (rotationPoints[0].value * Math.PI / 180).toFixed(8);
        chain += `,rotate=${radians}:ow=rotw(${radians}):oh=roth(${radians}):c=black@0`;
      }
      if (fadeIn > 0 && clip.transitionIn.type === 'crossfade') {
        chain += `,fade=t=in:st=0:d=${fadeIn.toFixed(4)}:alpha=1`;
      }
      if (fadeOut > 0 && clip.transitionOut.type === 'crossfade') {
        chain += `,fade=t=out:st=${(durSec - fadeOut).toFixed(4)}:d=${fadeOut.toFixed(4)}:alpha=1`;
      }
      const opacityPoints = getClipPositionPoints(clip, 'opacity');
      const alphaTerms: string[] = [];
      if (opacityPoints.length > 1) alphaTerms.push('clip(' + clipPositionExpression(clip, 'opacity', 1, true) + ',0,1)');
      if (fadeIn > 0 && clip.transitionIn.type === 'wipe_left') {
        alphaTerms.push('gte(X,W*(1-clip(T/' + fadeIn.toFixed(6) + ',0,1)))');
      }
      if (fadeOut > 0 && clip.transitionOut.type === 'wipe_left') {
        alphaTerms.push('lt(X,W*clip((' + durSec.toFixed(6) + '-T)/' + fadeOut.toFixed(6) + ',0,1))');
      }
      if (alphaTerms.length) {
        if (opacityPoints.length === 1) alphaTerms.push(opacityPoints[0].value.toFixed(4));
        chain += ",format=yuva420p,geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':a='alpha(X,Y)*" + alphaTerms.join('*') + "'";
      } else if (opacityPoints[0].value < 1) {
        chain += `,colorchannelmixer=aa=${opacityPoints[0].value.toFixed(4)}`;
      }
      if (scalePoints.length > 1) {
        const scale = clipPositionExpression(clip, 'scale', 1, true);
        chain += `,scale=w='max(2,ceil(iw*(${scale})/2)*2)':h='max(2,ceil(ih*(${scale})/2)*2)':eval=frame,setsar=1`;
      }
      chain += `,setpts=PTS-STARTPTS+${startSec.toFixed(3)}/TB[${label}]`;
      filterParts.push(chain);

      const endSec = startSec + durSec;
      const slideIn = fadeIn && clip.transitionIn.type === 'slide_up' ?
        '+H*(1-clip((t-' + startSec.toFixed(6) + ')/' + fadeIn.toFixed(6) + ',0,1))' : '';
      const slideOut = fadeOut && clip.transitionOut.type === 'slide_up' ?
        '-H*(1-clip((' + endSec.toFixed(6) + '-t)/' + fadeOut.toFixed(6) + ',0,1))' : '';
      filterParts.push(
        `[${currentBase}][${label}]overlay=x='(W-w)/2+(${clipPositionExpression(clip, 'x', options.width / timeline.width)})':y='(H-h)/2+(${clipPositionExpression(clip, 'y', options.height / timeline.height)})${slideIn}${slideOut}':enable='gte(t,${startSec.toFixed(4)})*lt(t,${endSec.toFixed(4)})':eof_action=pass[${overlaidLabel}]`
      );
      currentBase = overlaidLabel;
    }

    // Burn visible captions and text overlays when requested.
    const hasTextOrCaptions = timeline.clips.some(
      (c) => trackMap.get(c.trackId)?.visible && (c.kind === 'caption' || c.kind === 'text') && c.textOverlay?.text
    );
    if (options.burnCaptions && hasTextOrCaptions) {
      if (!caps.hasAssFilter) throw new Error('This FFmpeg build cannot burn in captions and text overlays. Use a build with libass or turn off caption burn-in.');
      const assPath = path.join(options.workDir, 'captions.ass');
      await fs.writeFile(assPath, buildAssSubtitles(timeline), 'utf8');
      const escapedAss = assPath.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'");
      filterParts.push(`[${currentBase}]ass='${escapedAss}'[vfinal]`);
      videoOutLabel = '[vfinal]';
    } else {
      filterParts.push(`[${currentBase}]format=yuv420p[vfinal]`);
      videoOutLabel = '[vfinal]';
    }
  }

  // Audio mix graph
  let audioOutLabel = '';
  if (audioClips.length > 0 && options.format !== 'gif') {
    const aLabels: string[] = [];
    const musicLabels: string[] = [];
    const dialogueLabels: string[] = [];
    const effectLabels: string[] = [];
    let aCounter = 0;
    for (const clip of audioClips) {
      if (!clip.mediaAssetId) continue;
      const info = assetFileMap.get(clip.mediaAssetId);
      if (!info || !info.hasAudio) continue;
      const idx = ensureInput(info.path);
      const track = trackMap.get(clip.trackId);
      const trackVolume = track?.volume ?? 1;
      const volumePoints = getClipPositionPoints(clip, 'volume');
      const durSec = Math.max(0.05, ticksToSeconds(clip.durationTicks));
      const startMs = Math.max(0, Math.round(ticksToMs(clip.timelineStartTicks)));
      const srcStartSec = ticksToSeconds(clip.sourceStartTicks);
      const speed = clip.speed || 1;
      const srcDur = durSec * speed;
      const aLabel = `aclip${aCounter++}`;

      let aChain = `[${idx}:a]atrim=start=${srcStartSec.toFixed(3)}:duration=${srcDur.toFixed(3)},asetpts=PTS-STARTPTS`;
      if (Math.abs(speed - 1) > 0.001) {
        const step = speed < 0.5 ? 0.5 : speed > 2 ? 2 : speed;
        aChain += `,atempo=${step.toFixed(6)}`;
        if (step !== speed) aChain += `,atempo=${(speed / step).toFixed(6)}`;
      }
      if (clip.audio.denoise) {
        aChain += `,afftdn=nf=-25`;
      }
      if (clip.audio.normalizeLoudness) {
        aChain += `,loudnorm=I=-16:TP=-1.5:LRA=11`;
      }
      if (clip.audio.fadeInTicks > 0) {
        aChain += `,afade=t=in:st=0:d=${Math.min(durSec, ticksToSeconds(clip.audio.fadeInTicks)).toFixed(3)}`;
      }
      if (clip.audio.fadeOutTicks > 0) {
        const fd = Math.min(durSec, ticksToSeconds(clip.audio.fadeOutTicks));
        aChain += `,afade=t=out:st=${Math.max(0, durSec - fd).toFixed(3)}:d=${fd.toFixed(3)}`;
      }
      const pan = Math.max(-1, Math.min(1, clip.audio.pan ?? 0));
      if (pan) {
        const left = (1 - Math.max(0, pan)).toFixed(4);
        const right = (1 + Math.min(0, pan)).toFixed(4);
        aChain += `,aformat=channel_layouts=stereo,pan=stereo|c0=${left}*c0|c1=${right}*c1`;
      }
      const volume = volumePoints.length > 1
        ? clipPositionExpression(clip, 'volume', trackVolume, true)
        : (volumePoints[0].value * trackVolume).toFixed(4);
      aChain += `,volume='clip(${volume},0,3)':eval=frame,adelay=${startMs}|${startMs}[${aLabel}]`;
      filterParts.push(aChain);
      aLabels.push(`[${aLabel}]`);
      (track?.type === 'music' ? musicLabels : track?.type === 'sfx' ? effectLabels : dialogueLabels).push(`[${aLabel}]`);
    }

    if (aLabels.length > 0) {
      const duration = totalSec.toFixed(3);
      const silence = `anullsrc=r=44100:cl=stereo:d=${duration}[asilence]`;
      if (timeline.duckMusic && musicLabels.length && dialogueLabels.length) {
        const bus = (labels: string[], name: string) =>
          `${labels.join('')}amix=inputs=${labels.length}:normalize=0,aresample=44100,aformat=channel_layouts=stereo,apad,atrim=duration=${duration}[${name}]`;
        filterParts.push(silence, bus(musicLabels, 'musicbus'), bus(dialogueLabels, 'speechbus'),
          '[speechbus]asplit=2[sidechain][dialogue]',
          '[musicbus][sidechain]sidechaincompress=threshold=0.01:ratio=8:attack=20:release=300[ducked]',
          `[asilence][dialogue][ducked]${effectLabels.join('')}amix=inputs=${effectLabels.length + 3}:duration=first:normalize=0[afinal]`);
      } else {
        filterParts.push(silence,
          `[asilence]${aLabels.join('')}amix=inputs=${aLabels.length + 1}:duration=first:normalize=0[afinal]`);
      }
      audioOutLabel = '[afinal]';
    }
  }

  if (!audioOutLabel && !isAudioOnly && options.format !== 'gif') {
    filterParts.push(`anullsrc=r=44100:cl=stereo:d=${totalSec.toFixed(3)}[afinal]`);
    audioOutLabel = '[afinal]';
  }
  if (!audioOutLabel && isAudioOnly) {
    filterParts.push(`anullsrc=r=44100:cl=stereo:d=${totalSec.toFixed(3)}[afinal]`);
    audioOutLabel = '[afinal]';
  }

  args.push('-filter_complex', filterParts.join(';'));

  let encoderUsed = 'none';
  if (options.format === 'mp3') {
    args.push('-map', audioOutLabel, '-c:a', 'libmp3lame', '-b:a', '192k');
    encoderUsed = 'libmp3lame';
  } else if (options.format === 'wav') {
    args.push('-map', audioOutLabel, '-c:a', 'pcm_s16le');
    encoderUsed = 'pcm_s16le';
  } else if (options.format === 'gif') {
    args.push('-map', videoOutLabel, '-vf', 'fps=12,scale=480:-1:flags=lanczos');
    encoderUsed = 'gif';
  } else if (options.format === 'webm') {
    args.push('-map', videoOutLabel, '-map', audioOutLabel, '-c:v', 'libvpx-vp9', '-crf', '32', '-b:v', '0', '-c:a', 'libopus');
    encoderUsed = 'libvpx-vp9';
  } else {
    const useVT = (process.env.VIDEO_ENCODER ?? 'auto') !== 'libx264' && caps.hasVideoToolbox;
    encoderUsed = useVT ? 'h264_videotoolbox' : 'libx264';
    args.push(
      '-map',
      videoOutLabel,
      '-map',
      audioOutLabel,
      '-c:v',
      encoderUsed,
      ...(useVT ? ['-b:v', '4500k'] : ['-preset', 'veryfast', '-crf', '20']),
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '160k',
      '-movflags',
      '+faststart'
    );
  }

  args.push('-progress', 'pipe:1', options.outputPath);

  onProgress?.(5, 'Compiling timeline filter graph');

  try {
    await runFFmpegWithProgress(
      caps.ffmpegPath,
      args,
      totalMs,
      (pct) => onProgress?.(Math.min(92, 5 + Math.round(pct * 0.87)), 'Rendering media'),
      options.signal
    );
  } catch (err) {
    // Automatic Apple Silicon fallback: if h264_videotoolbox fails, retry with libx264
    if (encoderUsed === 'h264_videotoolbox' && !options.signal?.aborted) {
      const fallbackArgs = args.map((a) => (a === 'h264_videotoolbox' ? 'libx264' : a));
      const idx = fallbackArgs.indexOf('-b:v');
      if (idx !== -1) fallbackArgs.splice(idx, 2, '-preset', 'veryfast', '-crf', '20');
      encoderUsed = 'libx264';
      await runFFmpegWithProgress(
        caps.ffmpegPath,
        fallbackArgs,
        totalMs,
        (pct) => onProgress?.(Math.min(92, 5 + Math.round(pct * 0.87)), 'Rendering media (libx264 fallback)'),
        options.signal
      );
    } else {
      throw err;
    }
  }

  onProgress?.(95, 'Verifying rendered output');
  const probed = await probeMediaFile(options.outputPath);
  return {
    outputPath: options.outputPath,
    encoderUsed,
    durationMs: probed.durationMs || totalMs,
  };
}

async function runFFmpegWithProgress(
  ffmpegPath: string,
  args: string[],
  expectedDurationMs: number,
  onProgress?: (pct: number) => void,
  signal?: AbortSignal
): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegPath, args, { shell: false });
    let stderrTail = '';

    const onAbort = () => {
      proc.kill('SIGTERM');
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    proc.stdout.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      for (const line of text.split('\n')) {
        if (line.startsWith('out_time_us=')) {
          const us = Number(line.split('=')[1]);
          if (Number.isFinite(us) && expectedDurationMs > 0) {
            const pct = Math.min(100, Math.max(0, Math.round((us / 1000 / expectedDurationMs) * 100)));
            onProgress?.(pct);
          }
        }
      }
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-4000);
    });

    proc.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort);
      if (signal?.aborted) {
        reject(new Error('Render job cancelled by user'));
        return;
      }
      if (code === 0) {
        onProgress?.(100);
        resolve();
      } else {
        reject(new Error(`FFmpeg exited with code ${code}: ${stderrTail.slice(-600)}`));
      }
    });

    proc.on('error', (err) => {
      signal?.removeEventListener('abort', onAbort);
      reject(err);
    });
  });
}

export async function runDeterministicQA(
  renderedFilePath: string,
  expectedDurationMs: number,
  expectedWidth: number,
  expectedHeight: number,
  isAudioOnly = false
): Promise<QAReport> {
  const { ffmpegPath } = getBinaries();
  const meta = await probeMediaFile(renderedFilePath);
  const checks: QACheckItem[] = [];

  // 1. Duration match check (within 650ms tolerance)
  const diffMs = Math.abs(meta.durationMs - expectedDurationMs);
  checks.push({
    name: 'Duration Accuracy',
    passed: diffMs <= 650,
    severity: diffMs <= 650 ? 'info' : 'warning',
    message:
      diffMs <= 650
        ? `Output duration ${meta.durationMs}ms matches timeline (${expectedDurationMs}ms)`
        : `Output duration ${meta.durationMs}ms differs from timeline ${expectedDurationMs}ms by ${diffMs}ms`,
  });

  // 2. Resolution & stream check
  if (!isAudioOnly) {
    const resOk = meta.hasVideo && meta.width === expectedWidth && meta.height === expectedHeight;
    checks.push({
      name: 'Resolution & Video Stream',
      passed: resOk,
      severity: resOk ? 'info' : 'error',
      message: resOk
        ? `Verified ${meta.width}x${meta.height} (${meta.videoCodec})`
        : `Expected ${expectedWidth}x${expectedHeight} video stream, got ${meta.width}x${meta.height}`,
    });
  }

  // 3. Audio presence & volumedetect
  let maxVolumeDb: number | null = null;
  if (meta.hasAudio) {
    const { stderr } = await execFileAsync(
      ffmpegPath,
      ['-i', renderedFilePath, '-af', 'volumedetect', '-vn', '-f', 'null', '-'],
      { timeout: 60_000 }
    ).catch((e: { stderr?: string }) => ({ stdout: '', stderr: e.stderr ?? '' }));
    const m = stderr.match(/max_volume:\s*([-\d.]+)\s*dB/);
    if (m) maxVolumeDb = parseFloat(m[1]);
    const clipping = maxVolumeDb !== null && maxVolumeDb > -0.1;
    checks.push({
      name: 'Audio Clipping Check',
      passed: !clipping,
      severity: clipping ? 'warning' : 'info',
      message:
        maxVolumeDb !== null
          ? `Peak audio level: ${maxVolumeDb} dB`
          : 'Audio stream verified',
    });
  } else {
    checks.push({
      name: 'Audio Stream Presence',
      passed: false,
      severity: 'warning',
      message: 'No audio stream detected in output',
    });
  }

  // 4. Black frames detection (skip for pure audio)
  let blackFramesCount = 0;
  if (!isAudioOnly) {
    const { stderr } = await execFileAsync(
      ffmpegPath,
      ['-i', renderedFilePath, '-vf', 'blackdetect=d=0.6:pix_th=0.10', '-an', '-f', 'null', '-'],
      { timeout: 60_000 }
    ).catch((e: { stderr?: string }) => ({ stdout: '', stderr: e.stderr ?? '' }));
    blackFramesCount = (stderr.match(/black_start:/g) ?? []).length;
    checks.push({
      name: 'Black Frame Inspection',
      passed: blackFramesCount === 0,
      severity: blackFramesCount > 0 ? 'warning' : 'info',
      message:
        blackFramesCount === 0
          ? 'No prolonged black gaps detected'
          : `Detected ${blackFramesCount} black segment(s) >= 0.6s`,
    });
  }

  const hasError = checks.some((c) => !c.passed && c.severity === 'error');
  return {
    passed: !hasError,
    durationMs: meta.durationMs,
    width: meta.width,
    height: meta.height,
    hasVideo: meta.hasVideo,
    hasAudio: meta.hasAudio,
    blackFramesCount,
    maxVolumeDb,
    checks,
  };
}
