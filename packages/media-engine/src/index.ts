import { execFile, spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  COLOR_PRESETS,
  TimelineClip,
  TimelineDocument,
  ticksToMs,
  ticksToSeconds,
} from '@framenex/shared';
import { getTimelineDurationTicks } from '@framenex/timeline-engine';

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
    const { stdout } = await execFileAsync(ffmpegPath, ['-hide_banner', '-encoders'], { timeout: 8000 });
    caps.ffmpegAvailable = true;
    caps.hasVideoToolbox = stdout.includes('h264_videotoolbox');
    caps.hasLibx264 = stdout.includes('libx264');
    caps.hasLibvpx = stdout.includes('libvpx');
  } catch {
    caps.ffmpegAvailable = false;
  }

  try {
    const { stdout } = await execFileAsync(ffmpegPath, ['-hide_banner', '-filters'], { timeout: 8000 });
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
  minDurationSec = 0.55
): Promise<SilenceInterval[]> {
  const { ffmpegPath } = getBinaries();
  const { stderr } = await execFileAsync(
    ffmpegPath,
    [
      '-i',
      inputPath,
      '-af',
      `silencedetect=noise=${noiseDb}dB:d=${minDurationSec}`,
      '-f',
      'null',
      '-',
    ],
    { timeout: 120_000, maxBuffer: 8 * 1024 * 1024 }
  ).catch((err: { stderr?: string }) => ({ stdout: '', stderr: err.stderr ?? '' }));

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
  const { ffmpegPath } = getBinaries();
  const { stderr } = await execFileAsync(
    ffmpegPath,
    [
      '-i',
      inputPath,
      '-vf',
      `select='gt(scene,${threshold})',showinfo`,
      '-f',
      'null',
      '-',
    ],
    { timeout: 120_000, maxBuffer: 8 * 1024 * 1024 }
  ).catch((err: { stderr?: string }) => ({ stdout: '', stderr: err.stderr ?? '' }));

  const scenes: SceneCut[] = [];
  for (const line of stderr.split('\n')) {
    const m = line.match(/pts_time:([\d.]+)/);
    if (m) {
      scenes.push({
        timestampMs: Math.round(parseFloat(m[1]) * 1000),
        score: threshold,
      });
    }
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

function formatAssTime(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const h = Math.floor(safe / 3600000);
  const m = Math.floor((safe % 3600000) / 60000);
  const s = Math.floor((safe % 60000) / 1000);
  const cs = Math.floor((safe % 1000) / 10);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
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
Style: Caption,${cs.fontFamily || 'Arial'},${cs.fontSize || 44},${primaryColor},${highlightColor},&H00000000,&H80000000,-1,0,0,0,100,100,0,0,3,2,1,${alignment},48,48,54,1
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
      const rawText = cs.uppercase && clip.kind === 'caption'
        ? clip.textOverlay.text.toUpperCase()
        : clip.textOverlay.text;
      const sanitized = rawText.replace(/\r?\n/g, '\\N').replace(/[{}]/g, '');
      const colorOverride = clip.kind === 'caption' && clip.textOverlay.color !== cs.color
        ? `{\\c${hexToAssColor(clip.textOverlay.color, '00')}}`
        : '';
      events.push(
        `Dialogue: 0,${formatAssTime(startMs)},${formatAssTime(endMs)},${styleName},,0,0,0,,${colorOverride}${sanitized}`
      );
    }
  }

  return header + events.join('\n') + '\n';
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
  assetFileMap: Map<string, { path: string; hasAudio: boolean; hasVideo: boolean }>,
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

  // Visual clips (video, broll, image, procedural) ordered by track order (bottom-up) then start tick
  const visualClips = timeline.clips
    .filter((c) => {
      const tr = trackMap.get(c.trackId);
      if (!tr || !tr.visible) return false;
      return c.kind === 'video' || c.kind === 'image' || c.kind === 'procedural';
    })
    .sort((a, b) => {
      const ta = trackMap.get(a.trackId)?.order ?? 0;
      const tb = trackMap.get(b.trackId)?.order ?? 0;
      if (ta !== tb) return tb - ta; // higher order = base layer
      return a.timelineStartTicks - b.timelineStartTicks;
    });

  // Audio-producing clips
  const audioClips = timeline.clips.filter((c) => {
    const tr = trackMap.get(c.trackId);
    if (!tr || tr.muted) return false;
    if (anySolo && !tr.solo) return false;
    if (c.audio.muted || c.audio.volume <= 0) return false;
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
  const ensureInput = (filePath: string): number => {
    if (fileInputIdx.has(filePath)) return fileInputIdx.get(filePath)!;
    args.push('-i', filePath);
    const idx = inputIdx++;
    fileInputIdx.set(filePath, idx);
    return idx;
  };

  // Pre-register all referenced files
  for (const clip of [...visualClips, ...audioClips]) {
    if (clip.mediaAssetId) {
      const info = assetFileMap.get(clip.mediaAssetId);
      if (info) ensureInput(info.path);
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
      if (clip.kind === 'procedural') {
        const bg = (clip.proceduralBgColor ?? '#1E1B4B').replace('#', '0x');
        chain = `color=c=${bg}:s=${options.width}x${options.height}:r=${options.fps}:d=${durSec.toFixed(3)},format=yuv420p`;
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

        const scaleW = Math.round(options.width * (clip.transform.scale || 1));
        const scaleH = Math.round(options.height * (clip.transform.scale || 1));
        const evenW = Math.max(2, scaleW % 2 === 0 ? scaleW : scaleW + 1);
        const evenH = Math.max(2, scaleH % 2 === 0 ? scaleH : scaleH + 1);
        chain += `,scale=${evenW}:${evenH}:force_original_aspect_ratio=decrease,pad=${options.width}:${options.height}:(ow-iw)/2:(oh-ih)/2:color=#09090B,setsar=1`;
      }

      if (brightness !== 0 || contrast !== 1 || saturation !== 1) {
        chain += `,eq=brightness=${brightness.toFixed(3)}:contrast=${contrast.toFixed(3)}:saturation=${saturation.toFixed(3)}`;
      }
      if (clip.transitionIn.type === 'fade_black' || clip.transitionIn.type === 'crossfade') {
        const td = Math.min(durSec / 2, ticksToSeconds(clip.transitionIn.durationTicks || 12000));
        if (td > 0.05) chain += `,fade=t=in:st=0:d=${td.toFixed(3)}`;
      }
      if (clip.transitionOut.type === 'fade_black' || clip.transitionOut.type === 'crossfade') {
        const td = Math.min(durSec / 2, ticksToSeconds(clip.transitionOut.durationTicks || 12000));
        if (td > 0.05) chain += `,fade=t=out:st=${Math.max(0, durSec - td).toFixed(3)}:d=${td.toFixed(3)}`;
      }

      chain += `,setpts=PTS-STARTPTS+${startSec.toFixed(3)}/TB[${label}]`;
      filterParts.push(chain);

      const endSec = startSec + durSec;
      filterParts.push(
        `[${currentBase}][${label}]overlay=x=${Math.round(clip.transform.x)}:y=${Math.round(clip.transform.y)}:enable='between(t,${startSec.toFixed(3)},${endSec.toFixed(3)})':eof_action=pass[${overlaidLabel}]`
      );
      currentBase = overlaidLabel;
    }

    // Burn captions / text overlays via ASS if enabled and present
    const hasTextOrCaptions = timeline.clips.some(
      (c) => (c.kind === 'caption' || c.kind === 'text') && c.textOverlay?.text
    );
    if (options.burnCaptions && hasTextOrCaptions && caps.hasAssFilter) {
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
    let aCounter = 0;
    for (const clip of audioClips) {
      if (!clip.mediaAssetId) continue;
      const info = assetFileMap.get(clip.mediaAssetId);
      if (!info || !info.hasAudio) continue;
      const idx = ensureInput(info.path);
      const track = trackMap.get(clip.trackId);
      const vol = Math.max(0, Math.min(3, (clip.audio.volume ?? 1) * (track?.volume ?? 1)));
      const durSec = Math.max(0.05, ticksToSeconds(clip.durationTicks));
      const startMs = Math.max(0, Math.round(ticksToMs(clip.timelineStartTicks)));
      const srcStartSec = ticksToSeconds(clip.sourceStartTicks);
      const speed = clip.speed || 1;
      const srcDur = durSec * speed;
      const aLabel = `aclip${aCounter++}`;

      let aChain = `[${idx}:a]atrim=start=${srcStartSec.toFixed(3)}:duration=${srcDur.toFixed(3)},asetpts=PTS-STARTPTS`;
      if (Math.abs(speed - 1) > 0.01) {
        const safeSpeed = Math.max(0.5, Math.min(2.0, speed));
        aChain += `,atempo=${safeSpeed.toFixed(3)}`;
      }
      if (clip.audio.denoise) {
        aChain += `,afftdn=nf=-25`;
      }
      if (clip.audio.normalizeLoudness) {
        aChain += `,loudnorm=I=-16:TP=-1.5:LRA=11`;
      }
      if (clip.audio.fadeInTicks > 0) {
        aChain += `,afade=t=in:st=0:d=${ticksToSeconds(clip.audio.fadeInTicks).toFixed(3)}`;
      }
      if (clip.audio.fadeOutTicks > 0) {
        const fd = ticksToSeconds(clip.audio.fadeOutTicks);
        aChain += `,afade=t=out:st=${Math.max(0, durSec - fd).toFixed(3)}:d=${fd.toFixed(3)}`;
      }
      aChain += `,volume=${vol.toFixed(3)},adelay=${startMs}|${startMs}[${aLabel}]`;
      filterParts.push(aChain);
      aLabels.push(`[${aLabel}]`);
    }

    if (aLabels.length > 0) {
      filterParts.push(
        `anullsrc=r=44100:cl=stereo:d=${totalSec.toFixed(3)}[asilence];${aLabels.join('')}[asilence]amix=inputs=${aLabels.length + 1}:duration=first:normalize=0[afinal]`
      );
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
