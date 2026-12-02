import mongoose from 'mongoose';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { env } from '../config/env.js';
import { connectDatabase, MediaAssetModel } from '../db/models.js';
import { getPrivateSourceStorage, hashFileSha256, storage } from '../storage/storageAdapter.js';

async function main() {
  const apply = process.argv.includes('--apply');
  const limitArg = process.argv.find((argument) => argument.startsWith('--limit='))?.slice(8);
  const limit = limitArg ? Number(limitArg) : 100;
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new Error('Use a batch limit between 1 and 1000');
  const after = process.argv.find((argument) => argument.startsWith('--after='))?.slice(8);
  if (after && !/^[a-f0-9]{24}$/.test(after)) throw new Error('Invalid media cursor');
  await connectDatabase(env.MONGODB_URI);
  const candidates = MediaAssetModel.find({ sourceStorageBackend: { $ne: 's3' }, storageKey: /^(originals|generated)\//,
    status: 'ready', ...(after ? { _id: { $gt: after } } : {}) }).sort({ _id: 1 }).limit(limit).cursor();
  const totals = { scanned: 0, verified: 0, migrated: 0, failed: 0 };
  let lastId: string | undefined;
  for await (const asset of candidates) {
    lastId = String(asset._id);
    totals.scanned++;
    try {
      const file = storage.resolveSafePath(asset.storageKey);
      const stat = await fs.stat(file);
      const sha256 = await hashFileSha256(file);
      if (!stat.isFile() || stat.size !== asset.sizeBytes) throw new Error('Source size mismatch');
      if (asset.storageKey.startsWith('originals/') && sha256 !== asset.sha256) throw new Error('Original checksum mismatch');
      totals.verified++;
      if (!apply) continue;
      const objects = getPrivateSourceStorage(asset.storageKey);
      if (!objects) throw new Error('Source storage is unavailable');
      const signal = AbortSignal.timeout(10 * 60_000);
      try {
        await objects.putOriginal(asset.storageKey, file, stat.size, sha256, signal);
      } catch (error) {
        if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode !== 412) throw error;
        const remote = await objects.open(asset.storageKey, signal);
        const hash = createHash('sha256');
        let bytes = 0;
        for await (const chunk of remote.stream) {
          bytes += chunk.length;
          if (bytes > stat.size) throw new Error('Existing cloud object exceeds expected size');
          hash.update(chunk);
        }
        if (remote.size !== stat.size || bytes !== stat.size || hash.digest('hex') !== sha256) {
          throw new Error('Existing cloud object does not match local source');
        }
      }
      const change = await MediaAssetModel.updateOne({
        _id: asset._id, ownerId: asset.ownerId, storageKey: asset.storageKey,
        sha256: asset.sha256, sourceStorageBackend: { $ne: 's3' },
      }, { $set: { sourceStorageBackend: 's3', sha256 } });
      if (change.modifiedCount !== 1) throw new Error('Media record changed during migration');
      totals.migrated++;
    } catch (error) {
      totals.failed++;
      console.error('Media migration failed', String(asset._id), error instanceof Error ? error.message : 'Unknown error');
    }
  }
  console.log(JSON.stringify({ apply, ...totals, lastId }));
  if (totals.failed) process.exitCode = 1;
}

try {
  await main();
} finally {
  await mongoose.disconnect();
}
