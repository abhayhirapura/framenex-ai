import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { promisify } from 'node:util';
import { detectSilences } from '@framenex/media-engine';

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
  languageHint = 'auto'
): Promise<TranscriptionResult> {
  const groqKey = process.env.GROQ_API_KEY;
  const openAiKey = process.env.OPENAI_API_KEY;
  const pref = process.env.AI_STT_PROVIDER || 'auto';

  if ((pref === 'auto' || pref === 'groq_whisper') && groqKey) {
    const segments = await callOpenAICompatibleWhisper(
      'https://api.groq.com/openai/v1/audio/transcriptions',
      groqKey,
      'whisper-large-v3-turbo',
      audioOrVideoPath,
      languageHint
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
      languageHint
    );
    if (segments) {
      return { provider: 'openai_whisper', language: languageHint, segments };
    }
  }

  if ((pref === 'auto' || pref === 'local_whisper') && process.env.WHISPER_BIN_PATH) {
    try {
      const { stdout } = await execFileAsync(
        process.env.WHISPER_BIN_PATH,
        [audioOrVideoPath, '--output_format', 'json'],
        { timeout: 120_000 }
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
  const silences = await detectSilences(audioOrVideoPath, -34, 0.45).catch(() => []);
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
  if (speechSpans.length === 0 && durationMs > 0) {
    const step = Math.min(3000, durationMs);
    for (let t = 0; t < durationMs; t += step) {
      speechSpans.push({ startMs: t, endMs: Math.min(durationMs, t + step) });
    }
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

async function callOpenAICompatibleWhisper(
  url: string,
  apiKey: string,
  model: string,
  filePath: string,
  languageHint: string
): Promise<TranscriptSegment[] | null> {
  try {
    const buf = await fs.readFile(filePath);
    const form = new FormData();
    form.append('file', new Blob([buf]), 'audio.mp4');
    form.append('model', model);
    form.append('response_format', 'verbose_json');
    if (languageHint && languageHint !== 'auto' && languageHint !== 'hinglish') {
      form.append('language', languageHint);
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      signal: AbortSignal.timeout(45_000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      segments?: Array<{ start: number; end: number; text: string }>;
      text?: string;
    };
    if (data.segments?.length) {
      return data.segments.map((s, idx) => ({
        id: `seg-${idx + 1}`,
        startMs: Math.round(s.start * 1000),
        endMs: Math.round(s.end * 1000),
        text: s.text.trim(),
        speaker: 'Speaker 1',
        words: [],
      }));
    }
    return null;
  } catch {
    return null;
  }
}
