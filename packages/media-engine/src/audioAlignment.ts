import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const SAMPLE_RATE = 8_000;
const FRAME_MS = 10;
const SAMPLE_COUNT = SAMPLE_RATE * FRAME_MS / 1_000;
const DECODE_SECONDS = 30;
const MIN_OVERLAP_FRAMES = 300;
const MIN_LAG_DISTANCE = 20;

export interface MulticamAudioAlignment {
  /** Add this value to the candidate clip's position to align it with the reference origin. */
  offsetMs: number;
  correlation: number;
  overlapMs: number;
}

async function decodeFingerprint(source: string, signal?: AbortSignal) {
  const { stdout } = await execFileAsync(process.env.FFMPEG_PATH || 'ffmpeg', [
    '-v', 'error', '-nostdin', '-i', source, '-map', '0:a:0', '-vn', '-sn', '-dn',
    '-t', String(DECODE_SECONDS), '-af', 'highpass=f=120,lowpass=f=3000',
    '-ac', '1', '-ar', String(SAMPLE_RATE), '-f', 's16le', 'pipe:1',
  ], { encoding: 'buffer', maxBuffer: SAMPLE_RATE * DECODE_SECONDS * 2 + 8_192, timeout: 30_000, signal, shell: false });
  const energy = new Float64Array(Math.floor(stdout.length / (SAMPLE_COUNT * 2)));
  for (let frame = 0; frame < energy.length; frame++) {
    let squareSum = 0;
    for (let sample = 0; sample < SAMPLE_COUNT; sample++) {
      const value = stdout.readInt16LE((frame * SAMPLE_COUNT + sample) * 2) / 32768;
      squareSum += value * value;
    }
    energy[frame] = Math.log(0.00001 + squareSum / SAMPLE_COUNT);
  }
  // Local log-energy differences minimize bias from microphone gain and steady background noise.
  return energy.slice(2).map((value, index) => value - energy[index]);
}

export async function alignMulticamAudio(referencePath: string, candidatePath: string, options: {
  maxOffsetMs?: number;
  signal?: AbortSignal;
} = {}): Promise<MulticamAudioAlignment | null> {
  const searchMs = options.maxOffsetMs ?? 12_000;
  if (!Number.isFinite(searchMs) || searchMs < 0 || searchMs > 15_000) {
    throw new Error('Multicam audio search bound must be between 0 and 15000 milliseconds');
  }
  const [reference, candidate] = await Promise.all([
    decodeFingerprint(referencePath, options.signal),
    decodeFingerprint(candidatePath, options.signal),
  ]);
  options.signal?.throwIfAborted();
  if (Math.min(reference.length, candidate.length) < MIN_OVERLAP_FRAMES) return null;

  const maximum = Math.floor(searchMs / FRAME_MS);
  const scores: { lag: number; score: number; count: number }[] = [];
  for (let lag = -maximum; lag <= maximum; lag++) {
    const refStart = Math.max(0, lag);
    const candidateStart = Math.max(0, -lag);
    const count = Math.min(reference.length - refStart, candidate.length - candidateStart);
    if (count < MIN_OVERLAP_FRAMES) continue;

    let xy = 0;
    let xx = 0;
    let yy = 0;
    let xSum = 0;
    let ySum = 0;
    for (let i = 0; i < count; i++) {
      const x = reference[refStart + i];
      const y = candidate[candidateStart + i];
      xSum += x;
      ySum += y;
      xy += x * y;
      xx += x * x;
      yy += y * y;
    }
    const xVariance = xx - xSum * xSum / count;
    const yVariance = yy - ySum * ySum / count;
    if (Math.min(xVariance, yVariance) / count < 0.005) continue;
    scores.push({ lag, score: (xy - xSum * ySum / count) / Math.sqrt(xVariance * yVariance), count });
  }

  scores.sort((a, b) => b.score - a.score || b.count - a.count);
  const best = scores[0];
  if (!best || best.score < 0.5) return null;
  const runnerUp = scores.find(({ lag }) => Math.abs(lag - best.lag) >= MIN_LAG_DISTANCE);
  if (runnerUp && best.score - runnerUp.score < 0.08) return null;
  return {
    offsetMs: best.lag * FRAME_MS,
    correlation: Math.min(1, best.score),
    overlapMs: best.count * FRAME_MS,
  };
}
