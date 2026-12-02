import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { alignMulticamAudio } from './audioAlignment.js';

const sampleRate = 8_000;

function wave(samples: Int16Array) {
  const wav = Buffer.alloc(44 + samples.length * 2);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((sample, i) => wav.writeInt16LE(sample, 44 + i * 2));
  return wav;
}

test('audio sync finds a known offset despite gain difference and rejects ambiguous recordings', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'framenex-audio-align-'));
  try {
    const duration = sampleRate * 9;
    let random = 91;
    const reference = new Int16Array(duration);
    let amplitude = 0;
    for (let i = 0; i < reference.length; i++) {
      if (i % 320 === 0) {
        random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
        amplitude = (random >>> 17) * 0.85;
      }
      reference[i] = Math.round(amplitude * Math.sin(2 * Math.PI * 420 * i / sampleRate));
    }
    const clipOffset = 1230;
    const candidate = reference.slice(clipOffset / 1000 * sampleRate).map((sample) => Math.round(sample * 0.45));
    const ref = join(directory, 'reference.wav');
    const alt = join(directory, 'angle.wav');
    const silent = join(directory, 'silent.wav');
    const repeating = join(directory, 'periodic.wav');
    const period = reference.slice(0, sampleRate);
    await Promise.all([
      writeFile(ref, wave(reference)),
      writeFile(alt, wave(candidate)),
      writeFile(silent, wave(new Int16Array(duration))),
      writeFile(repeating, wave(reference.map((_, i) => period[i % period.length]))),
    ]);
    const aligned = await alignMulticamAudio(ref, alt, { maxOffsetMs: 2500 });
    assert.ok(aligned);
    assert.ok(Math.abs(aligned.offsetMs - clipOffset) <= 10);
    assert.ok(aligned.correlation > 0.75);
    const reversed = await alignMulticamAudio(alt, ref, { maxOffsetMs: 2500 });
    assert.ok(reversed);
    assert.ok(Math.abs(reversed.offsetMs + clipOffset) <= 10);
    assert.equal(await alignMulticamAudio(ref, silent), null);
    assert.equal(await alignMulticamAudio(repeating, repeating, { maxOffsetMs: 2500 }), null);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
