import crypto from 'node:crypto';
import { createReadStream, promises as fs } from 'node:fs';
import path from 'node:path';
import { Router, Response } from 'express';
import multer from 'multer';
import { assembleUpload, chunkBytes, createUploadSession, receivedChunks, storeChunk, UploadError, uploadManifestSchema, withUploadSession } from '../storage/uploadSessions.js';
import { inspectMagicBytes, probeMediaFile } from '@framenex/media-engine';
import { env } from '../config/env.js';
import {
  MediaAssetModel,
  ProcessingJobModel,
  ProjectModel,
  TranscriptModel,
  UserModel,
  WorkspaceModel,
  isValidObjectId,
} from '../db/models.js';
import { AuthedRequest, requireAuth } from '../middleware/auth.js';
import { QUEUE_NAMES, mediaIngestQueue } from '../queues/queues.js';
import { storage } from '../storage/storageAdapter.js';

export const mediaRouter = Router();
mediaRouter.use(requireAuth);

const tmpUploadDir = path.join(env.LOCAL_STORAGE_PATH, '_tmp_uploads');
const maxUploadBytes = env.MAX_UPLOAD_MB * 1024 * 1024;
const upload = multer({ dest: tmpUploadDir, limits: { fileSize: maxUploadBytes + 1, files: 1, fields: 2 } });
const uploadChunk = multer({ dest: tmpUploadDir, limits: { fileSize: chunkBytes + 1, files: 1, fields: 1 } });

const formats: Record<string, { kind: 'video' | 'audio' | 'image'; mimeType: string; families: string[] }> = {
  '.mp4': { kind: 'video', mimeType: 'video/mp4', families: ['isobmff'] },
  '.mov': { kind: 'video', mimeType: 'video/quicktime', families: ['isobmff'] },
  '.webm': { kind: 'video', mimeType: 'video/webm', families: ['ebml'] },
  '.mkv': { kind: 'video', mimeType: 'video/x-matroska', families: ['ebml'] },
  '.m4v': { kind: 'video', mimeType: 'video/mp4', families: ['isobmff'] },
  '.mp3': { kind: 'audio', mimeType: 'audio/mpeg', families: ['mp3'] },
  '.wav': { kind: 'audio', mimeType: 'audio/wav', families: ['riff', 'audio'] },
  '.m4a': { kind: 'audio', mimeType: 'audio/mp4', families: ['isobmff'] },
  '.aac': { kind: 'audio', mimeType: 'audio/aac', families: ['mp3', 'audio'] },
  '.ogg': { kind: 'audio', mimeType: 'audio/ogg', families: ['ogg'] },
  '.png': { kind: 'image', mimeType: 'image/png', families: ['png'] },
  '.jpg': { kind: 'image', mimeType: 'image/jpeg', families: ['jpeg'] },
  '.jpeg': { kind: 'image', mimeType: 'image/jpeg', families: ['jpeg'] },
  '.webp': { kind: 'image', mimeType: 'image/webp', families: ['webp', 'riff'] },
  '.gif': { kind: 'image', mimeType: 'image/gif', families: ['gif'] },
};

function getUploadFormat(filename: string) {
  const ext = path.extname(filename).toLowerCase();
  const format = formats[ext];
  if (!format) throw new UploadError(400, 'Unsupported file extension');
  return { ext, ...format };
}

async function ownedProject(ownerId: string, projectId: unknown) {
  if (projectId == null || projectId === '') return null;
  if (typeof projectId !== 'string' || !isValidObjectId(projectId)) {
    throw new UploadError(400, 'Invalid target project id');
  }
  const project = await ProjectModel.findOne({ _id: projectId, ownerId }).select('workspaceId');
  if (!project) throw new UploadError(403, 'Target project does not belong to you');
  return project;
}

function quotaFilter(ownerId: string, bytes: number) {
  return {
    _id: ownerId,
    $expr: { $lte: [
      { $add: [{ $ifNull: ['$storageUsedBytes', 0] }, bytes] },
      { $ifNull: ['$storageQuotaBytes', 5 * 1024 * 1024 * 1024] },
    ] },
  };
}

async function finalizeUpload(
  actor: NonNullable<AuthedRequest['user']>,
  file: { filename: string; sizeBytes: number; tempPath: string; projectId?: unknown },
) {
  if (file.sizeBytes > maxUploadBytes) throw new UploadError(413, 'Upload exceeds maximum file size');
  const format = getUploadFormat(file.filename);
  const project = await ownedProject(actor.id, file.projectId);
  const magic = await inspectMagicBytes(file.tempPath);
  if (!magic.valid || !format.families.includes(magic.detectedFamily)) {
    throw new UploadError(400, 'Invalid media signature for this file extension');
  }
  const probe = await probeMediaFile(file.tempPath).catch(() => null);
  if (!probe || (format.kind === 'audio' ? !probe.hasAudio : probe.width <= 0 || probe.height <= 0)) {
    throw new UploadError(400, 'File could not be verified as valid media');
  }

  const reserved = await UserModel.updateOne(quotaFilter(actor.id, file.sizeBytes), { $inc: { storageUsedBytes: file.sizeBytes } });
  if (reserved.modifiedCount !== 1) throw new UploadError(413, 'Storage quota exceeded');

  const storageKey = `originals/${actor.id}/${crypto.randomUUID()}${format.ext}`;
  let asset;
  let stored = false;
  try {
    const workspaceId = project?.workspaceId ?? (await WorkspaceModel.findOneAndUpdate(
      { slug: `studio-${actor.id}`, ownerId: actor.id },
      { $setOnInsert: {
        name: `${actor.name}'s Studio`,
        members: [{ userId: actor.id, role: 'owner' }],
      } },
      { upsert: true, new: true },
    ))._id;
    const saved = await storage.storeFromTemp(file.tempPath, storageKey);
    stored = true;
    asset = await MediaAssetModel.create({
      workspaceId,
      ownerId: actor.id,
      projectId: project?._id ?? null,
      originalFilename: path.basename(file.filename).slice(0, 160),
      storageKey,
      kind: format.kind,
      mimeType: format.mimeType,
      sizeBytes: saved.sizeBytes,
      sha256: saved.sha256,
      metadata: {
        durationMs: probe.durationMs,
        width: probe.width,
        height: probe.height,
        fps: probe.fps,
        videoCodec: probe.videoCodec,
        audioCodec: probe.audioCodec,
        hasVideo: probe.hasVideo,
        hasAudio: probe.hasAudio,
        bitrate: probe.bitrate,
      },
      status: 'processing',
    });
  } catch (error) {
    if (stored) await storage.deleteKey(storageKey);
    await UserModel.updateOne({ _id: actor.id }, { $inc: { storageUsedBytes: -file.sizeBytes } });
    throw error;
  }

  const jobId = crypto.randomBytes(12).toString('hex');
  const ingestJob = await ProcessingJobModel.create({
    _id: jobId,
    bullJobId: jobId,
    queueName: QUEUE_NAMES.MEDIA_INGEST,
    type: 'ingest',
    projectId: project?._id ?? null,
    mediaAssetId: asset._id,
    ownerId: actor.id,
    status: 'queued',
    progress: 0,
    stage: 'Queued for thumbnail, waveform & proxy generation',
    payload: { mediaAssetId: String(asset._id) },
  });

  try {
    await mediaIngestQueue.add('ingest-media', {
      processingJobId: jobId,
      mediaAssetId: String(asset._id),
      userId: actor.id,
    }, { jobId, attempts: 3, backoff: { type: 'exponential', delay: 2000 } });
  } catch {
    const failure = { status: 'failed', stage: 'Ingest queue unavailable. Retry the job.' };
    await ProcessingJobModel.updateOne({ _id: jobId, status: 'queued' }, { $set: failure });
    Object.assign(ingestJob, failure);
  }
  return { asset, ingestJob };
}

function uploadFailure(error: unknown, res: Response) {
  if (!(error instanceof UploadError)) throw error;
  res.status(error.status).json({ error: error.message });
}

function sessionRoot(req: AuthedRequest) {
  return path.join(tmpUploadDir, 'sessions', req.user!.id);
}

mediaRouter.get('/', async (req: AuthedRequest, res: Response) => {
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
  const kind = typeof req.query.kind === 'string' ? req.query.kind : undefined;
  const filter: Record<string, unknown> = { ownerId: req.user!.id };
  if (projectId && isValidObjectId(projectId)) filter.projectId = projectId;
  if (kind && ['video', 'audio', 'image'].includes(kind)) filter.kind = kind;

  const assets = await MediaAssetModel.find(filter).sort({ createdAt: -1 }).limit(100).lean();
  res.json({ assets });
});

mediaRouter.post('/upload', upload.single('file'), async (req: AuthedRequest, res: Response) => {
  const file = req.file;
  if (!file) {
    res.status(400).json({ error: 'No media file uploaded' });
    return;
  }
  try {
    res.status(201).json(await finalizeUpload(req.user!, {
      filename: file.originalname,
      sizeBytes: file.size,
      tempPath: file.path,
      projectId: req.body?.projectId,
    }));
  } catch (error) {
    uploadFailure(error, res);
  } finally {
    await fs.rm(file.path, { force: true });
  }
});

mediaRouter.post('/upload/init', async (req: AuthedRequest, res: Response) => {
  const parsed = uploadManifestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Filename, sizeBytes and a SHA-256 checksum are required' });
    return;
  }
  try {
    const manifest = parsed.data;
    getUploadFormat(manifest.filename);
    if (manifest.sizeBytes > maxUploadBytes) throw new UploadError(413, 'Upload exceeds maximum file size');
    await ownedProject(req.user!.id, manifest.projectId);
    if (!await UserModel.exists(quotaFilter(req.user!.id, manifest.sizeBytes))) {
      throw new UploadError(413, 'Storage quota exceeded');
    }
    res.status(201).json(await createUploadSession(sessionRoot(req), manifest));
  } catch (error) {
    uploadFailure(error, res);
  }
});

mediaRouter.get('/upload/:uploadId', async (req: AuthedRequest, res: Response) => {
  try {
    await withUploadSession(sessionRoot(req), String(req.params.uploadId), async (dir, manifest) => {
      const completed = await fs.stat(path.join(dir, 'complete.json')).catch(() => null);
      res.json({ manifest, received: await receivedChunks(dir, manifest), completed: Boolean(completed) });
    });
  } catch (error) {
    uploadFailure(error, res);
  }
});

mediaRouter.put('/upload/:uploadId/chunk', uploadChunk.single('chunk'), async (req: AuthedRequest, res: Response) => {
  const file = req.file;
  try {
    const rawIndex = req.query.index ?? req.body?.index;
    if (!file || typeof rawIndex !== 'string' || !/^\d+$/.test(rawIndex)) {
      throw new UploadError(400, 'Chunk file and valid index required');
    }
    const index = Number(rawIndex);
    await withUploadSession(sessionRoot(req), String(req.params.uploadId), async (dir, manifest) => {
      if (await fs.stat(path.join(dir, 'complete.json')).catch(() => null)) {
        throw new UploadError(409, 'Upload already completed');
      }
      await storeChunk(dir, manifest, index, file.path, file.size);
    });
    res.json({ receivedIndex: index });
  } catch (error) {
    uploadFailure(error, res);
  } finally {
    if (file) await fs.rm(file.path, { force: true });
  }
});

mediaRouter.post('/upload/:uploadId/complete', async (req: AuthedRequest, res: Response) => {
  try {
    const result = await withUploadSession(sessionRoot(req), String(req.params.uploadId), async (dir, manifest) => {
      const receipt = path.join(dir, 'complete.json');
      const completed = await fs.readFile(receipt, 'utf8').catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
        return null;
      });
      if (completed) return JSON.parse(completed);
      const tempPath = path.join(dir, `assembled-${crypto.randomUUID()}`);
      try {
        await assembleUpload(dir, manifest, tempPath);
        const result = await finalizeUpload(req.user!, { ...manifest, tempPath });
        const pending = path.join(dir, 'receipt.tmp');
        await fs.writeFile(pending, JSON.stringify(result));
        await fs.rename(pending, receipt);
        for (const entry of await fs.readdir(dir)) {
          if (entry.endsWith('.part')) await fs.rm(path.join(dir, entry), { force: true });
        }
        return result;
      } finally {
        await fs.rm(tempPath, { force: true });
      }
    });
    res.status(201).json(result);
  } catch (error) {
    uploadFailure(error, res);
  }
});

mediaRouter.delete('/upload/:uploadId', async (req: AuthedRequest, res: Response) => {
  try {
    await withUploadSession(sessionRoot(req), String(req.params.uploadId), (dir) => fs.rm(dir, { recursive: true, force: true }));
    res.sendStatus(204);
  } catch (error) {
    uploadFailure(error, res);
  }
});

mediaRouter.get('/:id/stream', async (req: AuthedRequest, res: Response) => {
  const id = String(req.params.id);
  if (!isValidObjectId(id)) {
    res.status(400).json({ error: 'Invalid media id' });
    return;
  }
  const asset = await MediaAssetModel.findById(id);
  if (!asset) {
    res.status(404).json({ error: 'Media asset not found' });
    return;
  }
  if (String(asset.ownerId) !== req.user!.id && req.user!.role !== 'admin') {
    res.status(403).json({ error: 'Access denied' });
    return;
  }

  const useProxy = req.query.quality === 'proxy' && asset.proxyStorageKey;
  const key = useProxy ? asset.proxyStorageKey! : asset.storageKey;
  const filePath = storage.resolveSafePath(key);
  const stat = await fs.stat(filePath).catch(() => null);
  if (!stat) {
    res.status(404).json({ error: 'Media file missing from storage' });
    return;
  }

  const range = req.headers.range;
  const contentType = useProxy ? 'video/mp4' : asset.mimeType || 'application/octet-stream';

  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    const first = match?.[1] || '';
    const last = match?.[2] || '';
    const start = first ? Number(first) : Math.max(0, stat.size - Number(last));
    const end = first && last ? Math.min(stat.size - 1, Number(last)) : stat.size - 1;
    if (
      !match || (!first && !last) ||
      (first && !Number.isSafeInteger(Number(first))) ||
      (last && !Number.isSafeInteger(Number(last))) ||
      start >= stat.size || end < start
    ) {
      res.status(416).setHeader('Content-Range', `bytes */${stat.size}`).end();
      return;
    }
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1,
      'Content-Type': contentType,
      'Cross-Origin-Resource-Policy': 'cross-origin',
    });
    createReadStream(filePath, { start, end }).on('error', (error) => res.destroy(error)).pipe(res);
  } else {
    res.writeHead(200, {
      'Content-Length': stat.size,
      'Accept-Ranges': 'bytes',
      'Content-Type': contentType,
      'Cross-Origin-Resource-Policy': 'cross-origin',
    });
    createReadStream(filePath).on('error', (error) => res.destroy(error)).pipe(res);
  }
});

mediaRouter.get('/:id/thumbnail', async (req: AuthedRequest, res: Response) => {
  const id = String(req.params.id);
  if (!isValidObjectId(id)) {
    res.status(400).json({ error: 'Invalid media id' });
    return;
  }
  const asset = await MediaAssetModel.findById(id);
  if (!asset || (String(asset.ownerId) !== req.user!.id && req.user!.role !== 'admin')) {
    res.status(404).json({ error: 'Thumbnail not found' });
    return;
  }
  if (!asset.thumbnailStorageKey) {
    res.status(404).json({ error: 'Thumbnail not generated yet' });
    return;
  }
  const filePath = storage.resolveSafePath(asset.thumbnailStorageKey);
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.sendFile(filePath, (error) => {
    if (!error) return;
    if (res.headersSent) res.destroy(error);
    else res.status(404).json({ error: 'Thumbnail not found' });
  });
});

mediaRouter.get('/:id/transcript', async (req: AuthedRequest, res: Response) => {
  const id = String(req.params.id);
  if (!isValidObjectId(id)) {
    res.status(400).json({ error: 'Invalid media id' });
    return;
  }
  const asset = await MediaAssetModel.findById(id);
  if (!asset || (String(asset.ownerId) !== req.user!.id && req.user!.role !== 'admin')) {
    res.status(404).json({ error: 'Media asset not found' });
    return;
  }
  const transcript = await TranscriptModel.findOne({ mediaAssetId: asset._id, ownerId: asset.ownerId }).lean();
  res.json({ transcript });
});

mediaRouter.delete('/:id', async (req: AuthedRequest, res: Response) => {
  const id = String(req.params.id);
  if (!isValidObjectId(id)) {
    res.status(400).json({ error: 'Invalid media id' });
    return;
  }
  const asset = await MediaAssetModel.findById(id);
  if (!asset) {
    res.status(404).json({ error: 'Media asset not found' });
    return;
  }
  if (String(asset.ownerId) !== req.user!.id && req.user!.role !== 'admin') {
    res.status(403).json({ error: 'Access denied' });
    return;
  }
  await storage.deleteKey(asset.storageKey);
  await storage.deleteKey(asset.proxyStorageKey);
  await storage.deleteKey(asset.thumbnailStorageKey);
  await TranscriptModel.deleteMany({ mediaAssetId: asset._id });
  if (asset.storageKey.startsWith('originals/')) {
    await UserModel.findByIdAndUpdate(asset.ownerId, { $inc: { storageUsedBytes: -asset.sizeBytes } });
  }
  await MediaAssetModel.findByIdAndDelete(asset._id);
  res.json({ deleted: true });
});
