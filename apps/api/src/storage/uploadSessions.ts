import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, promises as fs } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import { hashFileSha256 } from './storageAdapter.js';

export const chunkBytes = 8 * 1024 * 1024;
const lifetimeMs = 24 * 60 * 60 * 1000;
const maxOpenSessions = 3;
const uuid = z.string().uuid();

export const uploadManifestSchema = z.object({
  filename: z.string().trim().min(1).max(160),
  sizeBytes: z.number().int().positive().safe(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/i).transform((value) => value.toLowerCase()),
  projectId: z.string().regex(/^[a-f0-9]{24}$/i).nullish(),
});

export type UploadManifest = z.infer<typeof uploadManifestSchema> & { expiresAt: number };

export class UploadError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

function hasCode(error: unknown, code: string) {
  return (error as NodeJS.ErrnoException)?.code === code;
}

async function withLock<T>(dir: string, work: () => Promise<T>): Promise<T> {
  const lock = path.join(dir, '.lock');
  try {
    await fs.mkdir(lock);
  } catch (error) {
    if (hasCode(error, 'EEXIST')) throw new UploadError(409, 'Upload is busy. Retry shortly.');
    if (hasCode(error, 'ENOENT')) throw new UploadError(404, 'Upload session not found');
    throw error;
  }
  try {
    return await work();
  } finally {
    await fs.rm(lock, { recursive: true, force: true });
  }
}

function chunkPath(dir: string, index: number) {
  return path.join(dir, `${index}.part`);
}

export function chunkCount(size: number) {
  return Math.ceil(size / chunkBytes);
}

export async function createUploadSession(root: string, metadata: z.infer<typeof uploadManifestSchema>) {
  await fs.mkdir(root, { recursive: true });
  return withLock(root, async () => {
    const now = Date.now();
    let active = 0;
    for (const entry of await fs.readdir(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !uuid.safeParse(entry.name).success) continue;
      const dir = path.join(root, entry.name);
      const stat = await fs.stat(path.join(dir, 'manifest.json')).catch(() => null);
      if (!stat || now - stat.mtimeMs >= lifetimeMs) {
        await withLock(dir, () => fs.rm(dir, { recursive: true, force: true })).catch((error) => {
          if (!(error instanceof UploadError)) throw error;
        });
      } else if (!await fs.stat(path.join(dir, 'complete.json')).catch(() => null)) {
        active++;
      }
    }
    if (active >= maxOpenSessions) throw new UploadError(429, 'Too many unfinished upload sessions');
    const uploadId = randomUUID();
    const dir = path.join(root, uploadId);
    const expiresAt = now + lifetimeMs;
    await fs.mkdir(dir);
    try {
      await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ ...metadata, expiresAt }), { flag: 'wx' });
    } catch (error) {
      await fs.rm(dir, { recursive: true, force: true });
      throw error;
    }
    return { uploadId, expiresAt, chunkSizeBytes: chunkBytes, chunkCount: chunkCount(metadata.sizeBytes) };
  });
}

export async function withUploadSession<T>(
  root: string,
  id: string,
  work: (dir: string, manifest: UploadManifest) => Promise<T>
): Promise<T> {
  if (!uuid.safeParse(id).success) throw new UploadError(404, 'Upload session not found');
  const dir = path.join(root, id);
  return withLock(dir, async () => {
    const manifest: UploadManifest = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8'));
    if (manifest.expiresAt <= Date.now()) {
      await fs.rm(dir, { recursive: true, force: true });
      throw new UploadError(410, 'Upload session expired');
    }
    return work(dir, manifest);
  });
}

export async function storeChunk(dir: string, manifest: UploadManifest, index: number, tempPath: string, bytes: number) {
  if (!Number.isSafeInteger(index) || index < 0 || index >= chunkCount(manifest.sizeBytes)) {
    throw new UploadError(400, 'Chunk index out of bounds');
  }
  const expectedBytes = Math.min(chunkBytes, manifest.sizeBytes - index * chunkBytes);
  if (bytes !== expectedBytes) throw new UploadError(400, 'Chunk size does not match manifest');
  const target = chunkPath(dir, index);
  try {
    await fs.link(tempPath, target);
  } catch (error) {
    if (!hasCode(error, 'EEXIST')) throw error;
    if (await hashFileSha256(target) !== await hashFileSha256(tempPath)) {
      throw new UploadError(409, 'Chunk differs from the previously uploaded chunk');
    }
  }
}

export async function receivedChunks(dir: string, manifest: UploadManifest) {
  const files = new Set(await fs.readdir(dir));
  return Array.from({ length: chunkCount(manifest.sizeBytes) }, (_, index) => index)
    .filter((index) => files.has(path.basename(chunkPath(dir, index))));
}

export async function assembleUpload(dir: string, manifest: UploadManifest, target: string) {
  const chunks = await receivedChunks(dir, manifest);
  if (chunks.length !== chunkCount(manifest.sizeBytes)) throw new UploadError(409, 'Upload is missing chunks');
  const hash = createHash('sha256');
  let bytes = 0;
  async function* parts() {
    for (const index of chunks) {
      for await (const data of createReadStream(chunkPath(dir, index))) {
        bytes += data.length;
        if (bytes > manifest.sizeBytes) throw new UploadError(422, 'Upload exceeds its declared size');
        hash.update(data);
        yield data;
      }
    }
  }
  try {
    await pipeline(Readable.from(parts()), createWriteStream(target, { flags: 'wx' }));
    if (bytes !== manifest.sizeBytes || hash.digest('hex') !== manifest.sha256) {
      throw new UploadError(422, 'Upload checksum or size does not match its manifest');
    }
  } catch (error) {
    await fs.rm(target, { force: true });
    throw error;
  }
}
