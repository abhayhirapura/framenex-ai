import crypto from 'node:crypto';
import { createReadStream, createWriteStream, promises as fs } from 'node:fs';
import path from 'node:path';
import { env } from '../config/env.js';

export class StoragePathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StoragePathError';
  }
}

export class LocalStorageAdapter {
  private readonly rootDir: string;

  constructor(rootDir = env.LOCAL_STORAGE_PATH) {
    this.rootDir = path.resolve(rootDir);
  }

  async ensureInitialized(): Promise<void> {
    await fs.mkdir(this.rootDir, { recursive: true });
  }

  resolveSafePath(storageKey: string): string {
    const cleaned = storageKey.replace(/^\/+/, '');
    if (!cleaned || cleaned.includes('..') || cleaned.includes('\0')) {
      throw new StoragePathError('Invalid storage key');
    }
    const resolved = path.resolve(this.rootDir, cleaned);
    if (!resolved.startsWith(this.rootDir + path.sep)) {
      throw new StoragePathError('Path traversal detected');
    }
    return resolved;
  }

  async saveBuffer(storageKey: string, data: Buffer): Promise<{ fullPath: string; sha256: string; sizeBytes: number }> {
    const fullPath = this.resolveSafePath(storageKey);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, data);
    const sha256 = crypto.createHash('sha256').update(data).digest('hex');
    return { fullPath, sha256, sizeBytes: data.length };
  }

  async moveFromTemp(tempPath: string, storageKey: string): Promise<{ fullPath: string; sha256: string; sizeBytes: number }> {
    const fullPath = this.resolveSafePath(storageKey);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.copyFile(tempPath, fullPath);
    await fs.rm(tempPath, { force: true });
    const stat = await fs.stat(fullPath);
    const sha256 = await hashFileSha256(fullPath);
    return { fullPath, sha256, sizeBytes: stat.size };
  }

  async appendChunks(chunkPaths: string[], storageKey: string): Promise<{ fullPath: string; sha256: string; sizeBytes: number }> {
    const fullPath = this.resolveSafePath(storageKey);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    const out = createWriteStream(fullPath);
    for (const chunkPath of chunkPaths) {
      await new Promise<void>((resolve, reject) => {
        const rs = createReadStream(chunkPath);
        rs.on('error', reject);
        rs.on('end', resolve);
        rs.pipe(out, { end: false });
      });
    }
    await new Promise<void>((resolve) => out.end(resolve));
    const stat = await fs.stat(fullPath);
    const sha256 = await hashFileSha256(fullPath);
    return { fullPath, sha256, sizeBytes: stat.size };
  }

  async deleteKey(storageKey: string | null | undefined): Promise<void> {
    if (!storageKey) return;
    try {
      const fullPath = this.resolveSafePath(storageKey);
      await fs.rm(fullPath, { force: true });
    } catch {
      // ignore missing
    }
  }

  async exists(storageKey: string): Promise<boolean> {
    try {
      const fullPath = this.resolveSafePath(storageKey);
      await fs.access(fullPath);
      return true;
    } catch {
      return false;
    }
  }
}

export async function hashFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

export const storage = new LocalStorageAdapter();
