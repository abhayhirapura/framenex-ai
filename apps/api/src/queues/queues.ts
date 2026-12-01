import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import type { Server as SocketIOServer } from 'socket.io';
import { env } from '../config/env.js';

export const QUEUE_NAMES = {
  MEDIA_INGEST: 'media-ingest',
  MEDIA_ANALYZE: 'media-analyze',
  AI_TASKS: 'ai-tasks',
  RENDER_EXPORT: 'render-export',
} as const;

export const EVENTS_CHANNEL = 'framenex:events';
export const CANCEL_CHANNEL = 'framenex:cancel';

const redisConnection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
const pubSubSub = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
const pubSubPub = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });

export const mediaIngestQueue = new Queue(QUEUE_NAMES.MEDIA_INGEST, { connection: redisConnection });
export const mediaAnalyzeQueue = new Queue(QUEUE_NAMES.MEDIA_ANALYZE, { connection: redisConnection });
export const aiTasksQueue = new Queue(QUEUE_NAMES.AI_TASKS, { connection: redisConnection });
export const renderExportQueue = new Queue(QUEUE_NAMES.RENDER_EXPORT, { connection: redisConnection });

export function attachSocketEventBridge(io: SocketIOServer): void {
  pubSubSub.subscribe(EVENTS_CHANNEL).catch((err: unknown) => {
    console.error('Failed to subscribe to Redis events channel', err);
  });

  pubSubSub.on('message', (_channel: string, message: string) => {
    try {
      const event = JSON.parse(message) as { userId?: string; type: string; payload: unknown };
      if (event.userId) {
        io.to(`user:${event.userId}`).emit(event.type, event.payload);
      }
    } catch {
      // ignore malformed event
    }
  });
}

export async function publishJobCancel(jobId: string): Promise<void> {
  await pubSubPub.publish(CANCEL_CHANNEL, JSON.stringify({ jobId }));
}

export async function checkRedisHealth(): Promise<boolean> {
  try {
    const pong = await redisConnection.ping();
    return pong === 'PONG';
  } catch {
    return false;
  }
}

export async function getAllQueueStats() {
  const queues = [
    { name: QUEUE_NAMES.MEDIA_INGEST, q: mediaIngestQueue },
    { name: QUEUE_NAMES.MEDIA_ANALYZE, q: mediaAnalyzeQueue },
    { name: QUEUE_NAMES.AI_TASKS, q: aiTasksQueue },
    { name: QUEUE_NAMES.RENDER_EXPORT, q: renderExportQueue },
  ];
  return Promise.all(
    queues.map(async ({ name, q }) => ({
      name,
      counts: await q.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed'),
    }))
  );
}
