import { Router, Response } from 'express';
import { getLLMProviderStatus } from '@framenex/ai-engine';
import { detectMediaCapabilities } from '@framenex/media-engine';
import {
  AuditLogModel,
  MediaAssetModel,
  ProcessingJobModel,
  ProjectModel,
  RenderOutputModel,
  UserModel,
} from '../db/models.js';
import { AuthedRequest, requireAdmin, requireAuth } from '../middleware/auth.js';
import { checkRedisHealth, getAllQueueStats } from '../queues/queues.js';

export const adminRouter = Router();
adminRouter.use(requireAuth, requireAdmin);

adminRouter.get('/overview', async (_req: AuthedRequest, res: Response) => {
  const [usersCount, projectsCount, assetsCount, exportsCount, failedJobs, queueStats, redisOk, mediaCaps] =
    await Promise.all([
      UserModel.countDocuments(),
      ProjectModel.countDocuments(),
      MediaAssetModel.countDocuments(),
      RenderOutputModel.countDocuments(),
      ProcessingJobModel.find({ status: 'failed' }).sort({ createdAt: -1 }).limit(15).lean(),
      getAllQueueStats(),
      checkRedisHealth(),
      detectMediaCapabilities(),
    ]);

  const storageAgg = await MediaAssetModel.aggregate([
    { $group: { _id: null, totalBytes: { $sum: '$sizeBytes' } } },
  ]);

  res.json({
    counts: {
      users: usersCount,
      projects: projectsCount,
      mediaAssets: assetsCount,
      renders: exportsCount,
      totalStorageBytes: storageAgg[0]?.totalBytes ?? 0,
    },
    health: {
      redis: redisOk,
      ffmpeg: mediaCaps.ffmpegAvailable,
      ffprobe: mediaCaps.ffprobeAvailable,
      videoToolbox: mediaCaps.hasVideoToolbox,
      macosSay: mediaCaps.hasMacOSSay,
    },
    providers: {
      llm: getLLMProviderStatus(),
    },
    queues: queueStats,
    failedJobs,
  });
});

adminRouter.get('/audit-logs', async (_req: AuthedRequest, res: Response) => {
  const logs = await AuditLogModel.find().sort({ createdAt: -1 }).limit(50).lean();
  res.json({ logs });
});

adminRouter.get('/users', async (_req: AuthedRequest, res: Response) => {
  const users = await UserModel.find()
    .select('name email role storageUsedBytes storageQuotaBytes createdAt')
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();
  res.json({ users });
});
