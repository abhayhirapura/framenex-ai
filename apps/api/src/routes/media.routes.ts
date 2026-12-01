import crypto from 'node:crypto';
import { createReadStream, promises as fs } from 'node:fs';
import path from 'node:path';
import { Router, Response } from 'express';
import multer from 'multer';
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
const upload = multer({
  dest: tmpUploadDir,
  limits: {
    fileSize: env.MAX_UPLOAD_MB * 1024 * 1024,
  },
});

const ALLOWED_EXTS = new Set(['.mp4', '.mov', '.webm', '.mkv', '.m4v', '.mp3', '.wav', '.m4a', '.aac', '.ogg', '.png', '.jpg', '.jpeg', '.webp', '.gif']);

function inferKind(ext: string, mime: string): 'video' | 'audio' | 'image' {
  if (['.mp3', '.wav', '.m4a', '.aac', '.ogg'].includes(ext) || mime.startsWith('audio/')) return 'audio';
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext) || mime.startsWith('image/')) return 'image';
  return 'video';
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
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTS.has(ext)) {
      res.status(400).json({ error: `Unsupported file extension: ${ext || 'none'}` });
      return;
    }

    const magic = await inspectMagicBytes(file.path);
    if (!magic.valid) {
      res.status(400).json({ error: `Invalid media signature (${magic.detectedFamily}). Upload rejected.` });
      return;
    }

    const user = await UserModel.findById(req.user!.id);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    if (user.storageUsedBytes + file.size > user.storageQuotaBytes) {
      res.status(413).json({ error: 'Storage quota exceeded' });
      return;
    }

    let workspace = await WorkspaceModel.findOne({ ownerId: req.user!.id });
    if (!workspace) {
      workspace = await WorkspaceModel.create({
        name: `${user.name}'s Studio`,
        slug: `studio-${String(user._id)}`,
        ownerId: user._id,
        members: [{ userId: user._id, role: 'owner' }],
      });
    }

    const projectId =
      typeof req.body?.projectId === 'string' && isValidObjectId(req.body.projectId)
        ? req.body.projectId
        : null;
    if (projectId) {
      const ownsProject = await ProjectModel.exists({ _id: projectId, ownerId: req.user!.id });
      if (!ownsProject) {
        res.status(403).json({ error: 'Target project does not belong to you' });
        return;
      }
    }

    const probed = await probeMediaFile(file.path).catch(() => null);
    if (!probed || (!probed.hasVideo && !probed.hasAudio && probed.width === 0)) {
      res.status(400).json({ error: 'File could not be verified as valid video, audio, or image media' });
      return;
    }

    const kind = inferKind(ext, file.mimetype);
    const uuid = crypto.randomUUID();
    const storageKey = `originals/${req.user!.id}/${uuid}${ext}`;
    const saved = await storage.moveFromTemp(file.path, storageKey);

    const asset = await MediaAssetModel.create({
      workspaceId: workspace._id,
      ownerId: req.user!.id,
      projectId,
      originalFilename: path.basename(file.originalname).slice(0, 160),
      storageKey,
      kind,
      mimeType: file.mimetype || 'application/octet-stream',
      sizeBytes: saved.sizeBytes,
      sha256: saved.sha256,
      metadata: {
        durationMs: probed.durationMs,
        width: probed.width,
        height: probed.height,
        fps: probed.fps,
        videoCodec: probed.videoCodec,
        audioCodec: probed.audioCodec,
        hasVideo: probed.hasVideo,
        hasAudio: probed.hasAudio,
        bitrate: probed.bitrate,
      },
      status: 'processing',
    });

    await UserModel.findByIdAndUpdate(req.user!.id, { $inc: { storageUsedBytes: saved.sizeBytes } });

    const jobDoc = await ProcessingJobModel.create({
      queueName: QUEUE_NAMES.MEDIA_INGEST,
      type: 'ingest',
      projectId,
      mediaAssetId: asset._id,
      ownerId: req.user!.id,
      status: 'queued',
      progress: 0,
      stage: 'Queued for thumbnail, waveform & proxy generation',
      payload: { mediaAssetId: String(asset._id) },
    });

    const bullJob = await mediaIngestQueue.add(
      'ingest-media',
      {
        processingJobId: String(jobDoc._id),
        mediaAssetId: String(asset._id),
        userId: req.user!.id,
      },
      { attempts: 3, backoff: { type: 'exponential', delay: 2000 } }
    );
    jobDoc.bullJobId = String(bullJob.id);
    await jobDoc.save();

    res.status(201).json({ asset, ingestJob: jobDoc });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Media upload failed' });
  } finally {
    await fs.rm(file.path, { force: true }).catch(() => undefined);
  }
});

// Resumable chunked upload endpoints
mediaRouter.post('/upload/init', async (req: AuthedRequest, res: Response) => {
  const filename = String(req.body?.filename || 'upload.mp4');
  const ext = path.extname(filename).toLowerCase();
  if (!ALLOWED_EXTS.has(ext)) {
    res.status(400).json({ error: `Unsupported extension: ${ext}` });
    return;
  }
  const uploadId = crypto.randomUUID();
  const dir = path.join(tmpUploadDir, `chunked-${req.user!.id}-${uploadId}`);
  await fs.mkdir(dir, { recursive: true });
  res.status(201).json({ uploadId });
});

mediaRouter.put('/upload/:uploadId/chunk', upload.single('chunk'), async (req: AuthedRequest, res: Response) => {
  const uploadId = String(req.params.uploadId).replace(/[^a-zA-Z0-9-]/g, '');
  const index = Number(req.query.index ?? req.body?.index ?? 0);
  if (!req.file || !Number.isSafeInteger(index) || index < 0) {
    if (req.file) await fs.rm(req.file.path, { force: true });
    res.status(400).json({ error: 'Chunk file and valid index required' });
    return;
  }
  const dir = path.join(tmpUploadDir, `chunked-${req.user!.id}-${uploadId}`);
  await fs.mkdir(dir, { recursive: true });
  const target = path.join(dir, `${String(index).padStart(6, '0')}.part`);
  await fs.copyFile(req.file.path, target);
  await fs.rm(req.file.path, { force: true }).catch(() => undefined);
  res.json({ receivedIndex: index });
});

mediaRouter.post('/upload/:uploadId/complete', async (req: AuthedRequest, res: Response) => {
  const uploadId = String(req.params.uploadId).replace(/[^a-zA-Z0-9-]/g, '');
  const filename = String(req.body?.filename || 'video.mp4');
  const mimeType = String(req.body?.mimeType || 'video/mp4');
  const ext = path.extname(filename).toLowerCase();
  if (!ALLOWED_EXTS.has(ext)) {
    res.status(400).json({ error: 'Unsupported extension' });
    return;
  }

  const suppliedProjectId: unknown = req.body?.projectId;
  let projectId: string | null = null;
  if (suppliedProjectId != null) {
    if (typeof suppliedProjectId !== 'string' || !isValidObjectId(suppliedProjectId)) {
      res.status(400).json({ error: 'Invalid target project id' });
      return;
    }
    if (!await ProjectModel.exists({ _id: suppliedProjectId, ownerId: req.user!.id })) {
      res.status(403).json({ error: 'Target project does not belong to you' });
      return;
    }
    projectId = suppliedProjectId;
  }

  const dir = path.join(tmpUploadDir, `chunked-${req.user!.id}-${uploadId}`);
  try {
    const parts = (await fs.readdir(dir)).filter((f) => f.endsWith('.part')).sort();
    if (parts.length === 0) {
      res.status(400).json({ error: 'No chunks uploaded' });
      return;
    }
    const uuid = crypto.randomUUID();
    const storageKey = `originals/${req.user!.id}/${uuid}${ext}`;
    const saved = await storage.appendChunks(
      parts.map((p) => path.join(dir, p)),
      storageKey
    );
    const fullPath = storage.resolveSafePath(storageKey);
    const magic = await inspectMagicBytes(fullPath);
    if (!magic.valid) {
      await storage.deleteKey(storageKey);
      res.status(400).json({ error: 'Invalid media signature after assembly' });
      return;
    }
    const probed = await probeMediaFile(fullPath);
    let workspace = await WorkspaceModel.findOne({ ownerId: req.user!.id });
    if (!workspace) {
      workspace = await WorkspaceModel.create({
        name: `${req.user!.name}'s Studio`,
        slug: `studio-${req.user!.id}`,
        ownerId: req.user!.id,
        members: [{ userId: req.user!.id, role: 'owner' }],
      });
    }
    const asset = await MediaAssetModel.create({
      workspaceId: workspace._id,
      ownerId: req.user!.id,
      projectId,
      originalFilename: path.basename(filename).slice(0, 160),
      storageKey,
      kind: inferKind(ext, mimeType),
      mimeType,
      sizeBytes: saved.sizeBytes,
      sha256: saved.sha256,
      metadata: {
        durationMs: probed.durationMs,
        width: probed.width,
        height: probed.height,
        fps: probed.fps,
        videoCodec: probed.videoCodec,
        audioCodec: probed.audioCodec,
        hasVideo: probed.hasVideo,
        hasAudio: probed.hasAudio,
        bitrate: probed.bitrate,
      },
      status: 'processing',
    });
    const jobDoc = await ProcessingJobModel.create({
      queueName: QUEUE_NAMES.MEDIA_INGEST,
      type: 'ingest',
      projectId,
      mediaAssetId: asset._id,
      ownerId: req.user!.id,
      status: 'queued',
      progress: 0,
      stage: 'Queued for ingest',
      payload: { mediaAssetId: String(asset._id) },
    });
    await mediaIngestQueue.add('ingest-media', {
      processingJobId: String(jobDoc._id),
      mediaAssetId: String(asset._id),
      userId: req.user!.id,
    });
    res.status(201).json({ asset, ingestJob: jobDoc });
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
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
    createReadStream(filePath, { start, end }).pipe(res);
  } else {
    res.writeHead(200, {
      'Content-Length': stat.size,
      'Accept-Ranges': 'bytes',
      'Content-Type': contentType,
      'Cross-Origin-Resource-Policy': 'cross-origin',
    });
    createReadStream(filePath).pipe(res);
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
  createReadStream(filePath).pipe(res);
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
  const transcript = await TranscriptModel.findOne({ mediaAssetId: asset._id }).lean();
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
  await UserModel.findByIdAndUpdate(asset.ownerId, { $inc: { storageUsedBytes: -asset.sizeBytes } });
  await MediaAssetModel.findByIdAndDelete(asset._id);
  res.json({ deleted: true });
});
