# FrameNex AI — Deployment Guide

## 1. Local Development (Apple Silicon MacBook Air M1)
Prerequisites:
- Node.js `>= 20`
- MongoDB `7.x` listening on `127.0.0.1:27017`
- Redis `>= 7` listening on `127.0.0.1:6379`
- FFmpeg & FFprobe (`brew install ffmpeg` provides `h264_videotoolbox` hardware encoding)

Steps:
1. Copy `.env.example` to `.env` and set a strong `JWT_SECRET`.
2. Run `npm install && npm run build`.
3. Run `npm run dev` (starts `apps/api` on `:4000`, `apps/worker`, and `apps/web` on `:3000`).

## 2. Docker Compose Deployment
`infrastructure/docker-compose.yml` defines `mongodb`, `redis`, `api`, `worker`, and `web`.
Note: In Linux Docker containers, set `VIDEO_ENCODER=libx264` (already configured in `docker-compose.yml`) since Apple `h264_videotoolbox` is macOS-only.
