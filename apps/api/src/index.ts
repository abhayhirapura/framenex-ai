import http from 'node:http';
import cors from 'cors';
import express, { NextFunction, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import mongoose from 'mongoose';
import multer from 'multer';
import { Server as SocketIOServer } from 'socket.io';
import { detectMediaCapabilities } from '@framenex/media-engine';
import { env } from './config/env.js';
import { connectDatabase, UserModel, isValidObjectId } from './db/models.js';
import { verifyAuthToken } from './middleware/auth.js';
import { attachSocketEventBridge, checkRedisHealth, closeQueueConnections } from './queues/queues.js';
import { adminRouter } from './routes/admin.routes.js';
import { aiRouter } from './routes/ai.routes.js';
import { authRouter } from './routes/auth.routes.js';
import { docsRouter } from './routes/docs.routes.js';
import { jobsRouter } from './routes/jobs.routes.js';
import { mediaGrantRouter } from './routes/media-grants.routes.js';
import { EditConflictError } from './services/aiEdit.js';
import { mediaRouter } from './routes/media.routes.js';
import { projectsRouter } from './routes/projects.routes.js';
import { storage } from './storage/storageAdapter.js';

export async function createApiServer() {
  await storage.ensureInitialized();
  await connectDatabase(env.MONGODB_URI);

  const app = express();
  const server = http.createServer(app);
  const allowedOrigins = env.CORS_ORIGIN.split(',').map((s) => s.trim()).filter(Boolean);
  const io = new SocketIOServer(server, {
    cors: {
      origin: allowedOrigins,
      credentials: true,
    },
  });

  io.use((socket, next) => {
    const token = socket.handshake.auth?.token;
    if (typeof token !== 'string') {
      next(new Error('Unauthorized'));
      return;
    }
    const user = verifyAuthToken(token);
    if (!user || !isValidObjectId(user.id)) {
      next(new Error('Invalid token'));
      return;
    }
    void UserModel.exists({ _id: user.id }).then(async (account) => {
      if (!account) {
        next(new Error('Unauthorized'));
        return;
      }
      socket.data.user = user;
      await socket.join(`user:${user.id}`);
      next();
    }).catch(() => next(new Error('Session verification unavailable')));
  });

  attachSocketEventBridge(io);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );
  app.use(
    cors({
      origin: allowedOrigins,
      credentials: true,
    })
  );
  app.use(express.json({ limit: '4mb' }));

  const authLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 60,
    standardHeaders: true,
    legacyHeaders: false,
  });

  app.get('/livez', (_req, res) => res.json({ status: 'ok' }));

  app.get('/readyz', async (_req, res) => {
    const mongodb = mongoose.connection.readyState === 1;
    const redis = await checkRedisHealth();
    res.status(mongodb && redis ? 200 : 503).json({ ready: mongodb && redis, mongodb, redis });
  });

  app.get('/health', async (_req, res) => {
    const [redisOk, caps] = await Promise.all([checkRedisHealth(), detectMediaCapabilities()]);
    const mongoOk = mongoose.connection.readyState === 1;
    res.status(mongoOk && redisOk ? 200 : 503).json({
      status: mongoOk && redisOk ? 'ok' : 'degraded',
      services: {
        mongodb: mongoOk,
        redis: redisOk,
        ffmpeg: caps.ffmpegAvailable,
        ffprobe: caps.ffprobeAvailable,
        videoToolbox: caps.hasVideoToolbox,
      },
      uptimeSeconds: Math.round(process.uptime()),
    });
  });

  app.use('/api', docsRouter);
  app.use('/api', mediaGrantRouter);
  app.use('/api/auth', authLimiter, authRouter);
  app.use('/api/projects', projectsRouter);
  app.use('/api/media', mediaRouter);
  app.use('/api/ai', aiRouter);
  app.use('/api', jobsRouter);
  app.use('/api/admin', adminRouter);

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof EditConflictError || err instanceof mongoose.Error.VersionError) {
      res.status(409).json({ error: 'Project changed. Reload it before editing.' });
      return;
    }
    if (err instanceof multer.MulterError) {
      res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: err.message });
      return;
    }
    console.error('[API Error]', err instanceof Error ? err.name : 'Unknown error');
    res.status(500).json({ error: 'Internal server error' });
  });

  return { app, server, io };
}

// Start directly unless imported for integration tests
if (process.argv[1]?.endsWith('index.ts') || process.argv[1]?.endsWith('index.js')) {
  createApiServer()
    .then(({ server, io }) => {
      server.listen(env.PORT, env.HOST, () => {
        console.log(`FrameNex AI API listening on http://localhost:${env.PORT}`);
      });
      let closing = false;
      const shutdown = async () => {
        if (closing) return;
        closing = true;
        const deadline = setTimeout(() => process.exit(1), 10000);
        deadline.unref();
        try {
          await new Promise<void>((resolve) => { io.close(() => resolve()); });
          await Promise.all([closeQueueConnections(), mongoose.disconnect()]);
        } catch (error) {
          console.error('API shutdown failed', error instanceof Error ? error.name : 'Unknown error');
          process.exitCode = 1;
        } finally {
          clearTimeout(deadline);
        }
      };
      process.once('SIGTERM', () => void shutdown());
      process.once('SIGINT', () => void shutdown());
    })
    .catch((err) => {
      console.error('Failed to start FrameNex AI API', err);
      process.exit(1);
    });
}
