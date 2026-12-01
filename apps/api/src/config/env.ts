import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../../..');
dotenv.config({ path: path.join(repoRoot, '.env') });

const nodeEnv = process.env.NODE_ENV || 'development';
const developmentJwtSecret = 'framenex-local-dev-secret-change-in-production';
const configuredJwtSecret = process.env.JWT_SECRET?.trim();
if (
  nodeEnv === 'production' &&
  (
    !configuredJwtSecret ||
    Buffer.byteLength(configuredJwtSecret) < 32 ||
    configuredJwtSecret === developmentJwtSecret ||
    /^(replace|change)[-_ ]/i.test(configuredJwtSecret) ||
    new Set(configuredJwtSecret).size < 8
  )
) {
  throw new Error('Production JWT_SECRET must be a randomly generated secret of at least 32 bytes');
}

export const env = {
  NODE_ENV: nodeEnv,
  PORT: Number(process.env.PORT || 4000),
  HOST: process.env.HOST || '0.0.0.0',
  CORS_ORIGIN: process.env.CORS_ORIGIN || 'http://localhost:3000',
  MONGODB_URI: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/framenex_ai',
  REDIS_URL: process.env.REDIS_URL || 'redis://127.0.0.1:6379',
  JWT_SECRET: process.env.JWT_SECRET || developmentJwtSecret,
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '7d',
  LOCAL_STORAGE_PATH: path.resolve(repoRoot, process.env.LOCAL_STORAGE_PATH || './storage'),
  STORAGE_DRIVER: (process.env.STORAGE_DRIVER || 'local') as 'local' | 's3',
  MAX_UPLOAD_MB: Number(process.env.MAX_UPLOAD_MB || 500),
  REPO_ROOT: repoRoot,
};
