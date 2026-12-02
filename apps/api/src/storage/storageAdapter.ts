import crypto from 'node:crypto';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { constants, createReadStream, createWriteStream, promises as fs } from 'node:fs';
import os from 'node:os';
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

  async storeFromTemp(tempPath: string, storageKey: string): Promise<{ fullPath: string; sha256: string; sizeBytes: number }> {
    const fullPath = this.resolveSafePath(storageKey);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    const stat = await fs.stat(tempPath);
    const sha256 = await hashFileSha256(tempPath);
    try {
      await fs.link(tempPath, fullPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
      await fs.copyFile(tempPath, fullPath, constants.COPYFILE_EXCL);
    }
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

export class PrivateObjectStorage {
  constructor(private readonly client: S3Client, private readonly bucket: string,
    private readonly prefix: 'exports' | 'originals' | 'generated' | 'proxies' | 'thumbnails' = 'exports') {}

  private key(storageKey: string) {
    const [prefix, owner, name, extra] = storageKey.split('/');
    if (prefix !== this.prefix || !/^[a-f0-9]{24}$/.test(owner) || !/^[A-Za-z0-9_.-]{1,240}$/.test(name) ||
        extra !== undefined || storageKey.includes('..')) {
      throw new StoragePathError('Invalid private export object key');
    }
    return storageKey;
  }

  async upload(storageKey: string, filePath: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const upload = new Upload({
      client: this.client,
      params: { Bucket: this.bucket, Key: this.key(storageKey), Body: createReadStream(filePath) },
      partSize: 8 * 1024 * 1024,
      queueSize: 2,
      leavePartsOnError: false,
    });
    const abort = () => { void upload.abort(); };
    signal?.addEventListener('abort', abort, { once: true });
    try {
      await upload.done();
    } finally {
      signal?.removeEventListener('abort', abort);
    }
  }

  async putOriginal(storageKey: string, filePath: string, size: number, sha256: string, signal?: AbortSignal) {
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: this.key(storageKey),
      Body: createReadStream(filePath), ContentLength: size, IfNoneMatch: '*',
      ChecksumSHA256: Buffer.from(sha256, 'hex').toString('base64'),
    }), { abortSignal: signal });
  }

  async open(storageKey: string, signal?: AbortSignal, range?: string) {
    const response = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: this.key(storageKey), Range: range }), { abortSignal: signal });
    if (!(response.Body instanceof Readable) || typeof response.ContentLength !== 'number') {
      throw new Error('Object storage response was incomplete');
    }
    return { stream: response.Body, size: response.ContentLength };
  }

  async stageVerified(storageKey: string, target: string, checksum: string, size: number, signal?: AbortSignal) {
    const { stream, size: actual } = await this.open(storageKey, signal);
    if (actual !== size) { stream.destroy(); throw new Error('Cloud source size mismatch'); }
    let created = false;
    let received = 0;
    const digest = crypto.createHash('sha256');
    const verify = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        received += chunk.length;
        if (received > size) {
          done(new Error('Cloud source size mismatch'));
          return;
        }
        digest.update(chunk);
        done(null, chunk);
      },
    });
    try {
      const destination = createWriteStream(target, { flags: 'wx' });
      destination.once('open', () => { created = true; });
      await pipeline(stream, verify, destination, { signal });
      if (received !== size) throw new Error('Cloud source size mismatch');
      if (digest.digest('hex') !== checksum) throw new Error('Cloud source checksum mismatch');
    } catch (error) {
      if (created) await fs.rm(target, { force: true });
      throw error;
    }
  }

  async remove(storageKey: string) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: this.key(storageKey) }),
      { abortSignal: AbortSignal.timeout(15_000) });
  }
}

const configuredStorage = new Map<'exports' | 'originals' | 'generated' | 'proxies' | 'thumbnails', PrivateObjectStorage>();

export function getPrivateExportStorage() {
  return privateStorage('exports');
}

export function getPrivateSourceStorage(key?: string) {
  return privateStorage(key?.startsWith('generated/') ? 'generated' : 'originals');
}

export function getPrivateDerivativeStorage(kind: 'proxies' | 'thumbnails') {
  return privateStorage(kind);
}

function privateStorage(prefix: 'exports' | 'originals' | 'generated' | 'proxies' | 'thumbnails') {
  if (env.STORAGE_DRIVER !== 's3') return null;
  const prior = configuredStorage.get(prefix);
  if (prior) return prior;
  const bucket = (prefix === 'exports' ? process.env.S3_EXPORT_BUCKET : process.env.S3_SOURCE_BUCKET)?.trim();
  if (!bucket && prefix !== 'exports') return null;
  const region = process.env.AWS_REGION?.trim();
  const endpoint = process.env.S3_ENDPOINT?.trim();
  if (!bucket || !region) throw new Error('S3 export storage requires S3_EXPORT_BUCKET and AWS_REGION');
  if (endpoint && env.NODE_ENV === 'production' && new URL(endpoint).protocol !== 'https:') {
    throw new Error('Production S3_ENDPOINT must use HTTPS');
  }
  const instance = new PrivateObjectStorage(new S3Client({
    region, endpoint, forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
  }), bucket, prefix);
  configuredStorage.set(prefix, instance);
  return instance;
}

export async function mirrorGeneratedSource(
  key: string, file: string, size: number, sha256: string, signal?: AbortSignal,
): Promise<'s3' | 'local'> {
  if (!key.startsWith('generated/')) throw new StoragePathError('Expected a generated media key');
  const storage = getPrivateSourceStorage(key);
  if (!storage) return 'local';
  const timeout = AbortSignal.timeout(10 * 60_000);
  await storage.putOriginal(key, file, size, sha256, signal ? AbortSignal.any([signal, timeout]) : timeout);
  return 's3';
}

interface MediaSource {
  storageKey: string;
  sourceStorageBackend?: string | null;
  sha256: string;
  sizeBytes: number;
}

export async function materializeMediaSource(asset: MediaSource, scratch: string, name: string, signal?: AbortSignal) {
  if (asset.sourceStorageBackend !== 's3') return storage.resolveSafePath(asset.storageKey);
  const objects = getPrivateSourceStorage(asset.storageKey);
  if (!objects) throw new Error('Cloud source storage is unavailable');

  const file = path.join(scratch, name + path.extname(asset.storageKey));
  const timeout = AbortSignal.timeout(10 * 60_000);
  await objects.stageVerified(asset.storageKey, file, asset.sha256, asset.sizeBytes,
    signal ? AbortSignal.any([signal, timeout]) : timeout);
  return file;
}

export async function withMediaSource<T>(asset: MediaSource, use: (file: string) => Promise<T>, signal?: AbortSignal) {
  if (asset.sourceStorageBackend !== 's3') return use(storage.resolveSafePath(asset.storageKey));
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'framenex-source-'));
  try {
    return await use(await materializeMediaSource(asset, scratch, 'source', signal));
  } finally {
    await fs.rm(scratch, { recursive: true, force: true });
  }
}
