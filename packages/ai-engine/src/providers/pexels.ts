import { createWriteStream, promises as fs } from 'node:fs';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { inspectMagicBytes, probeMediaFile } from '@framenex/media-engine';

const maxStockBytes = 32 * 1024 * 1024;

function approvedUrl(value: unknown, ...hosts: string[]) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && hosts.includes(url.hostname) && !url.port && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

export async function findPexelsClip(query: string, durationMs: number, orientation: 'portrait' | 'landscape' | 'square', signal: AbortSignal) {
  const key = process.env.PEXELS_API_KEY;
  if (!key || !query.trim()) return null;
  const url = new URL('https://api.pexels.com/v1/videos/search');
  url.searchParams.set('query', query.trim().slice(0, 120));
  url.searchParams.set('orientation', orientation);
  url.searchParams.set('per_page', '5');
  const response = await fetch(url, { headers: { Authorization: key }, redirect: 'error', signal });
  if (!response.ok) return null;
  const data = await response.json() as { videos?: {
    id: number; duration: number; url: string; user?: { name?: string };
    video_files?: { file_type: string; width: number; height: number; link: string }[];
  }[] };
  if (!Array.isArray(data.videos)) return null;
  for (const entry of data.videos.slice(0, 5)) {
    if (!entry || !Number.isFinite(entry.duration) || !Number.isSafeInteger(entry.id) || entry.duration * 1000 < durationMs) continue;
    const page = approvedUrl(entry.url, 'www.pexels.com');
    if (!page || !Array.isArray(entry.video_files)) continue;
    const files = entry.video_files.filter((file) =>
      file && file.file_type === 'video/mp4' && file.width >= 320 && file.height >= 240 && Math.max(file.width, file.height) <= 1280)
      .sort((a, b) => b.width * b.height - a.width * a.height);
    for (const file of files) {
      const source = approvedUrl(file.link, 'videos.pexels.com', 'video-files.pexels.com');
      if (source) return { id: entry.id, page: page.href, source: source.href,
        credit: typeof entry.user?.name === 'string' ? entry.user.name.slice(0, 100) : 'Pexels contributor' };
    }
  }
  return null;
}

export async function downloadPexelsClip(source: string, outputPath: string, durationMs: number, signal: AbortSignal) {
  const url = approvedUrl(source, 'videos.pexels.com', 'video-files.pexels.com');
  if (!url) throw new Error('Unapproved stock media host');
  const response = await fetch(url, { redirect: 'error', signal });
  const length = Number(response.headers.get('content-length'));
  if (!response.ok || !response.body || length > maxStockBytes) throw new Error('Stock download unavailable');
  const file = await fs.open(outputPath, 'wx');
  let bytes = 0;
  try {
    const reader = response.body.getReader();
    async function* readChunks() {
      try {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          yield chunk.value;
        }
      } finally {
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
      }
    }
    await pipeline(Readable.from(readChunks()), new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        bytes += chunk.length;
        callback(bytes > maxStockBytes ? new Error('Stock media exceeds size limit') : null, chunk);
      },
    }), createWriteStream(outputPath, { fd: file.fd, autoClose: false }), { signal });
    const magic = await inspectMagicBytes(outputPath);
    if (!magic.valid || magic.detectedFamily !== 'isobmff') throw new Error('Invalid stock video format');
    const probe = await probeMediaFile(outputPath);
    if (!probe.hasVideo || probe.durationMs < durationMs) throw new Error('Stock video is too short');
    return { ...probe, sizeBytes: bytes };
  } catch (error) {
    await fs.rm(outputPath, { force: true });
    throw error;
  } finally {
    await file.close();
  }
}
