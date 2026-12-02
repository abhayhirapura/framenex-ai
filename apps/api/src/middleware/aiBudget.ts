import type { NextFunction, Response } from 'express';
import { AIRequestBudgetModel } from '../db/models.js';
import type { AuthedRequest } from './auth.js';

const DAY_MS = 86_400_000;
const configured = Number(process.env.AI_DAILY_REQUEST_LIMIT);
const dailyLimit = Number.isSafeInteger(configured) && configured > 0 ? configured : 100;

function getBucket(userId: string, now = Date.now()) {
  const resetMs = (Math.floor(now / DAY_MS) + 1) * DAY_MS;
  return { id: `${userId}:${resetMs}`, resetMs };
}

export async function getAIRequestBudget(req: AuthedRequest, res: Response, next: NextFunction) {
  const bucket = getBucket(req.user!.id);
  try {
    const record = await AIRequestBudgetModel.findById(bucket.id);
    const used = record?.used ?? 0;
    res.json({ limit: dailyLimit, used, remaining: Math.max(0, dailyLimit - used), resetsAt: new Date(bucket.resetMs) });
  } catch (error) {
    next(error);
  }
}

export async function consumeAIRequest(req: AuthedRequest, res: Response, next: NextFunction) {
  const bucket = getBucket(req.user!.id);
  try {
    await AIRequestBudgetModel.updateOne({ _id: bucket.id }, {
      $setOnInsert: { used: 0, expiresAt: new Date(bucket.resetMs + DAY_MS) },
    }, { upsert: true }).catch((error: { code?: number }) => {
      if (error.code !== 11000) throw error;
    });
    const result = await AIRequestBudgetModel.updateOne(
      { _id: bucket.id, used: { $lt: dailyLimit } }, { $inc: { used: 1 } });
    if (result.modifiedCount !== 1) {
      res.setHeader('Retry-After', Math.max(1, Math.ceil((bucket.resetMs - Date.now()) / 1000)));
      res.status(429).json({ error: 'Daily AI request budget exhausted', resetsAt: new Date(bucket.resetMs) });
      return;
    }
  } catch (error) {
    next(error);
    return;
  }
  next();
}
