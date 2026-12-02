import { execFile } from 'node:child_process';
import { openAsBlob, promises as fs } from 'node:fs';
import { promisify } from 'node:util';
import os from 'node:os';
import path from 'node:path';
import { detectSilences, extractWhisperAudio } from '@framenex/media-engine';

const execFileAsync = promisify(execFile);

export interface TranscriptWord {
  word: string;
  startMs: number;
  endMs: number;
  confidence: number;
}

export interface TranscriptSegment {
  id: string;
  startMs: number;
  endMs: number;
  text: string;
  speaker: string;
  words: TranscriptWord[];
}

export interface TranscriptionResult {
  provider: 'groq_whisper' | 'openai_whisper' | 'local_whisper' | 'speech_activity_fallback';
  language: string;
  segments: TranscriptSegment[];
}

/**
 * Transcribes a media file using configured Whisper providers (Groq / OpenAI / local whisper)
 * or falls back transparently to silence-segmented speech activity markers when unconfigured.
 */
export async function transcribeMediaFile(
  audioOrVideoPath: string,
  durationMs: number,
  languageHint = 'auto',
  options: { signal?: AbortSignal; onChunk?: (completed: number, total: number) => void | Promise<void> } = {},
): Promise<TranscriptionResult> {
  options.signal?.throwIfAborted();
  const groqKey = process.env.GROQ_API_KEY;
  const openAiKey = process.env.OPENAI_API_KEY;
  const pref = process.env.AI_STT_PROVIDER || 'auto';

  if ((pref === 'auto' || pref === 'groq_whisper') && groqKey) {
    const segments = await callOpenAICompatibleWhisper(
      'https://api.groq.com/openai/v1/audio/transcriptions',
      groqKey,
      'whisper-large-v3-turbo',
      audioOrVideoPath,
      languageHint, options.signal
    );
    if (segments) {
      return { provider: 'groq_whisper', language: languageHint, segments };
    }
  }

  if ((pref === 'auto' || pref === 'openai_whisper') && openAiKey) {
    const segments = await callOpenAICompatibleWhisper(
      'https://api.openai.com/v1/audio/transcriptions',
      openAiKey,
      'whisper-1',
      audioOrVideoPath,
      languageHint, options.signal
    );
    if (segments) {
      return { provider: 'openai_whisper', language: languageHint, segments };
    }
  }

  const binary = process.env.WHISPER_BIN_PATH;
  options.signal?.throwIfAborted();
  const model = process.env.WHISPER_MODEL_PATH;
  if ((pref === 'auto' || pref === 'local_whisper') && binary && model && durationMs <= 3_600_000) {
    try {
      return await runWhisperCpp(binary, model, audioOrVideoPath, durationMs, languageHint, options);
    } catch {
      options.signal?.throwIfAborted();
      // Report the activity fallback if inference is unavailable.
    }
  }

  if ((pref === 'auto' || pref === 'local_whisper') && binary && !model) {
    try {
      const { stdout } = await execFileAsync(
        binary,
        [audioOrVideoPath, '--output_format', 'json'],
        { timeout: 120_000, signal: options.signal, shell: false }
      );
      if (stdout.trim().startsWith('{')) {
        const parsed = JSON.parse(stdout) as { segments?: Array<{ start: number; end: number; text: string }> };
        if (parsed.segments?.length) {
          return {
            provider: 'local_whisper',
            language: languageHint,
            segments: parsed.segments.map((s, idx) => ({
              id: `seg-${idx + 1}`,
              startMs: Math.round(s.start * 1000),
              endMs: Math.round(s.end * 1000),
              text: s.text.trim(),
              speaker: 'Speaker 1',
              words: [],
            })),
          };
        }
      }
    } catch {
      // fall through to activity fallback
    }
  }

  // Deterministic speech-activity fallback using FFmpeg silencedetect
  options.signal?.throwIfAborted();
  const silences = await detectSilences(audioOrVideoPath, -34, 0.45, { requireDecodableAudio: true }).catch(() => null);
  if (!silences) return { provider: 'speech_activity_fallback', language: languageHint, segments: [] };
  const speechSpans: Array<{ startMs: number; endMs: number }> = [];
  let cursor = 0;
  for (const sil of silences) {
    if (sil.startMs > cursor + 250) {
      speechSpans.push({ startMs: cursor, endMs: sil.startMs });
    }
    cursor = Math.max(cursor, sil.endMs);
  }
  if (durationMs > cursor + 250) {
    speechSpans.push({ startMs: cursor, endMs: durationMs });
  }
  const segments: TranscriptSegment[] = speechSpans.map((span, idx) => ({
    id: `seg-${idx + 1}`,
    startMs: span.startMs,
    endMs: span.endMs,
    text: `Speech segment ${idx + 1} (${((span.endMs - span.startMs) / 1000).toFixed(1)}s) — edit caption or configure Whisper STT`,
    speaker: 'Speaker 1',
    words: [],
  }));

  return {
    provider: 'speech_activity_fallback',
    language: languageHint,
    segments,
  };
}

export function parseWhisperCppResult(output: unknown, languageHint: string): TranscriptionResult {
  if (!output || typeof output !== 'object' || !('transcription' in output) || !Array.isArray(output.transcription)) {
    throw new Error('Invalid whisper.cpp transcription output');
  }
  const result = 'result' in output ? output.result : null;
  const detectedLanguage = result && typeof result === 'object' && 'language' in result && typeof result.language === 'string'
    ? result.language : languageHint;
  const segments: TranscriptSegment[] = [];
  for (const entry of output.transcription) {
    if (!entry || typeof entry.text !== 'string' || !entry.offsets) continue;
    const { from, to } = entry.offsets;
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to <= from ||
        !entry.text.trim() || /^\[(?:BLANK_AUDIO|SILENCE)\]$/i.test(entry.text.trim())) continue;
    const words: TranscriptWord[] = [];
    for (const token of Array.isArray(entry.tokens) ? entry.tokens : []) {
      if (!token || typeof token.text !== 'string' || /^\[_.*_\]$/.test(token.text) || !token.text.trim()) continue;
      const startMs = token.offsets?.from;
      const endMs = token.offsets?.to;
      const previous = words.at(-1);
      if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs) || startMs < from || endMs > to || endMs < startMs) continue;
      const confidence = Number.isFinite(token.p) ? Math.min(1, Math.max(0, token.p)) : 0;
      if (previous && !/^\s/.test(token.text)) {
        previous.word += token.text;
        previous.endMs = Math.max(previous.endMs, endMs);
        previous.confidence = Math.min(previous.confidence, confidence);
      } else if (endMs > startMs) {
        words.push({ word: token.text.trim(), startMs, endMs, confidence });
      }
    }
    segments.push({ id: `seg-${segments.length + 1}`, startMs: from, endMs: to,
      text: entry.text.trim(), speaker: 'Speaker 1', words });
  }
  return { provider: 'local_whisper', language: detectedLanguage, segments };
}

const WHISPER_CHUNK_MS = 120_000;
const WHISPER_OVERLAP_MS = 2_000;

export function stitchWhisperWindows(windows: Array<{ offsetMs: number; ownsFromMs: number; ownsUntilMs: number; segments: TranscriptSegment[] }>) {
  const segments: TranscriptSegment[] = [];
  for (const { offsetMs, ownsFromMs, ownsUntilMs, segments: entries } of windows) {
    for (const entry of entries) {
      const startMs = offsetMs + entry.startMs;
      const endMs = offsetMs + entry.endMs;
      const center = (startMs + endMs) / 2;
      if (center < ownsFromMs || center >= ownsUntilMs) continue;
      const previous = segments.at(-1);
      if (previous && startMs < previous.endMs && entry.text.trim().toLowerCase() === previous.text.trim().toLowerCase()) continue;
      segments.push({ ...entry, id: `seg-${segments.length + 1}`, startMs, endMs,
        words: entry.words.map((word) => ({ ...word, startMs: word.startMs + offsetMs, endMs: word.endMs + offsetMs })) });
    }
  }
  return segments;
}

async function runWhisperCpp(binary: string, model: string, source: string, durationMs: number, languageHint: string,
  options: { signal?: AbortSignal; onChunk?: (completed: number, total: number) => void | Promise<void> },
) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'framenex-whisper-'));
  try {
    const audio = path.join(dir, 'input.wav');
    const output = path.join(dir, 'transcript');
    const jsonPath = output + '.json';
    const language = /^[a-z]{2,3}$/.test(languageHint) ? languageHint : 'auto';
    const device = process.env.WHISPER_CPU_ONLY === 'true' ? ['--no-gpu'] : [];
    const total = Math.max(1, Math.ceil(durationMs / WHISPER_CHUNK_MS));
    const windows: Parameters<typeof stitchWhisperWindows>[0] = [];
    let detected = languageHint;
    for (let index = 0; index < total; index++) {
      options.signal?.throwIfAborted();
      const ownsFromMs = index * WHISPER_CHUNK_MS;
      const ownsUntilMs = index + 1 === total ? Infinity : (index + 1) * WHISPER_CHUNK_MS;
      const offsetMs = Math.max(0, ownsFromMs - WHISPER_OVERLAP_MS);
      const readMs = total === 1 ? undefined : Math.min(durationMs, ownsUntilMs + WHISPER_OVERLAP_MS) - offsetMs;
      await extractWhisperAudio(source, audio, { startMs: offsetMs, durationMs: readMs, signal: options.signal });
      await fs.rm(jsonPath, { force: true });
      await execFileAsync(binary, ['-m', model, '-f', audio, '-l', language, '-ojf', '-sow', '-of', output, ...device], {
        timeout: 180_000, signal: options.signal, shell: false, maxBuffer: 4 * 1024 * 1024,
      });
      const stat = await fs.stat(jsonPath);
      if (stat.size > 8 * 1024 * 1024) throw new Error('Whisper transcript exceeds output limit');
      const result = parseWhisperCppResult(JSON.parse(await fs.readFile(jsonPath, 'utf8')), languageHint);
      if (result.segments.length && !windows.some((window) => window.segments.length)) detected = result.language;
      windows.push({ offsetMs, ownsFromMs, ownsUntilMs, segments: result.segments });
      await options.onChunk?.(index + 1, total);
    }
    const silences = total > 1 ? await detectSilences(source, -55, 0.8, { requireDecodableAudio: true }) : [];
    const segments = stitchWhisperWindows(windows).flatMap((segment) => {
      let { startMs, endMs } = segment;
      for (const silence of silences) {
        if (silence.startMs <= startMs && silence.endMs > startMs) startMs = silence.endMs;
        if (silence.endMs >= endMs && silence.startMs < endMs) endMs = silence.startMs;
      }
      if (startMs >= endMs) return [];
      return [{ ...segment, startMs, endMs, words: segment.words
        .filter((word) => word.endMs > startMs && word.startMs < endMs)
        .map((word) => ({ ...word, startMs: Math.max(startMs, word.startMs), endMs: Math.min(endMs, word.endMs) })) }];
    });
    return { provider: 'local_whisper' as const, language: detected,
      segments: segments.map((segment, index) => ({ ...segment, id: `seg-${index + 1}` })) };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function callOpenAICompatibleWhisper(
  url: string,
  apiKey: string,
  model: string,
  filePath: string,
  languageHint: string,
  signal?: AbortSignal,
): Promise<TranscriptSegment[] | null> {
  try {
    const { size } = await fs.stat(filePath);
    if (size > 24 * 1024 * 1024) return null;
    const file = await openAsBlob(filePath);
    const form = new FormData();
    form.append('file', file, path.basename(filePath));
    form.append('model', model);
    form.append('response_format', 'verbose_json');
    if (model === 'whisper-1') {
      for (const granularity of ['segment', 'word']) form.append('timestamp_granularities[]', granularity);
    }
    if (languageHint && languageHint !== 'auto' && languageHint !== 'hinglish') {
      form.append('language', languageHint);
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(45_000)]) : AbortSignal.timeout(45_000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      segments?: Array<{ start: number; end: number; text: string }>;
      words?: Array<{ start: number; end: number; word: string }>;
      text?: string;
    };
    if (data.segments?.length) {
      const words = Array.isArray(data.words) ? data.words.flatMap((word) => {
        if (typeof word?.word !== 'string' || !word.word.trim() || !Number.isFinite(word.start) ||
            !Number.isFinite(word.end) || word.start < 0 || word.end <= word.start) return [];
        return [{ word: word.word.trim(), startMs: Math.round(word.start * 1000),
          endMs: Math.round(word.end * 1000), confidence: 0 }];
      }) : [];
      return data.segments.map((s, idx) => ({
        id: `seg-${idx + 1}`,
        startMs: Math.round(s.start * 1000),
        endMs: Math.round(s.end * 1000),
        text: s.text.trim(),
        speaker: 'Speaker 1',
        words: words.filter((word) => word.startMs >= Math.round(s.start * 1000) && word.endMs <= Math.round(s.end * 1000)),
      }));
    }
    return null;
  } catch {
    return null;
  }
}
