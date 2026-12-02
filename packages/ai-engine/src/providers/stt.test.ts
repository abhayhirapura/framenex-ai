import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseWhisperCppResult, stitchWhisperWindows, transcribeMediaFile } from './stt.js';

test('whisper.cpp JSON preserves decoded language and millisecond ranges', () => {
  const transcription = parseWhisperCppResult({ result: { language: 'hi' }, transcription: [
    { offsets: { from: 350, to: 2930 }, text: ' नमस्ते ' },
    { offsets: { from: 5000, to: 4000 }, text: 'invalid' },
  ] }, 'auto');
  assert.equal(transcription.provider, 'local_whisper');
  assert.equal(transcription.language, 'hi');
  assert.deepEqual(transcription.segments.map(({ startMs, endMs, text }) => [startMs, endMs, text]), [[350, 2930, 'नमस्ते']]);
  assert.throws(() => parseWhisperCppResult({}, 'auto'), /Invalid whisper.cpp/);
});

test('whisper.cpp word timings join subwords and discard control tokens', () => {
  const result = parseWhisperCppResult({ transcription: [{
    text: 'Recording works', offsets: { from: 200, to: 900 },
    tokens: [
      { text: '[_BEG_]', offsets: { from: 200, to: 200 } },
      { text: ' Record', offsets: { from: 220, to: 400 }, p: 0.9 },
      { text: 'ing', offsets: { from: 400, to: 510 }, p: 0.8 },
      { text: ' works', offsets: { from: 600, to: 850 }, p: 0.95 },
    ],
  }] }, 'en');
  assert.deepEqual(result.segments[0].words, [
    { word: 'Recording', startMs: 220, endMs: 510, confidence: 0.8 },
    { word: 'works', startMs: 600, endMs: 850, confidence: 0.95 },
  ]);
});

test('overlapping windows retain the owning segment and shift native word timings', () => {
  const entry = (text: string, startMs: number, endMs: number) => ({
    id: 'seg-1', text, startMs, endMs, speaker: 'Speaker 1',
    words: [{ word: text, startMs, endMs, confidence: 0.9 }],
  });
  const segments = stitchWhisperWindows([
    { offsetMs: 0, ownsFromMs: 0, ownsUntilMs: 120_000,
      segments: [entry('opening', 400, 900), entry('boundary', 119_800, 120_800)] },
    { offsetMs: 118_000, ownsFromMs: 120_000, ownsUntilMs: Infinity,
      segments: [entry('boundary', 1800, 2800), entry('later', 3800, 4800)] },
  ]);
  assert.deepEqual(segments.map((segment) => [segment.id, segment.text, segment.startMs, segment.words[0].endMs]), [
    ['seg-1', 'opening', 400, 900], ['seg-2', 'boundary', 119_800, 120_800], ['seg-3', 'later', 121_800, 122_800],
  ]);
});

test('speech activity fallback emits no markers for silence or undecodable media', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'framenex-silence-'));
  const prior = process.env.AI_STT_PROVIDER;
  process.env.AI_STT_PROVIDER = 'speech_activity_fallback';
  try {
    const file = join(dir, 'silence.wav');
    const pcmBytes = 32_000;
    const wav = Buffer.alloc(44 + pcmBytes);
    wav.write('RIFF', 0);
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(16_000, 24);
    wav.writeUInt32LE(32_000, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write('data', 36);
    wav.writeUInt32LE(pcmBytes, 40);
    await writeFile(file, wav);
    for (const input of [file, join(dir, 'missing.wav')]) {
      const result = await transcribeMediaFile(input, 1000);
      assert.equal(result.provider, 'speech_activity_fallback');
      assert.deepEqual(result.segments, []);
    }
  } finally {
    if (prior === undefined) delete process.env.AI_STT_PROVIDER;
    else process.env.AI_STT_PROVIDER = prior;
    await rm(dir, { recursive: true, force: true });
  }
});
