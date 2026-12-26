# FrameNex AI

[Editor screenshots](#screenshots) · [Architecture](#architecture) · [Run locally](#local-setup)

For a local evaluation, clone `https://github.com/abhayhirapura/framenex-ai.git`, enter `framenex-ai`, and follow the setup below. The screenshots show the landing page and timeline editor.

FrameNex AI is a self-hosted video creation and non-destructive editing application. It combines a browser timeline, configurable AI-assisted editing, and queued FFmpeg processing in a TypeScript monorepo.

## Screenshots

Captured from the locally running application using a synthetic test project.

![FrameNex AI landing page](docs/screenshots/home.png)

![FrameNex AI timeline editor with a test title overlay](docs/screenshots/editor.png)

## Current capabilities

| Workflow | What you can do |
| --- | --- |
| Timeline editing | Work with multiple tracks, trim and split clips, add titles and captions, adjust audio, and restore timeline versions. Edits preserve original uploads. |
| Ingest and export | Upload media, including resumable uploads, and export MP4 through a background worker. Signed media grants protect playback and downloads. |
| AI-assisted editing | Turn instructions into validated timeline operations. Configure a compatible local or hosted model. The application identifies when the deterministic planner is used. |
| Prompt-to-video and Shorts | Build editable video drafts with narration, captions and background audio, or compose vertical clips from source footage. |
| Review and collaboration | Share review playback with revocable access and invite collaborators. Full concurrent editing acceptance remains open. |

Avatar generation, stock providers, private S3 workflows and independent-worker failover still need live verification. The [requirements tracker](REQUIREMENTS_TRACEABILITY.md) preserves the original 41-feature scope and remaining acceptance criteria. The [testing report](TESTING_REPORT.md) records the workflows exercised on the local stack and distinguishes local model inference from deterministic acceptance runs.

## Architecture

| Component | Responsibility |
| --- | --- |
| `apps/web` | Next.js and React editing studio, dashboard and review UI |
| `apps/api` | Express REST API, authentication, media access, project persistence and Socket.IO |
| `apps/worker` | BullMQ ingest, analysis, AI processing and render jobs |
| `packages/shared` and `packages/timeline-engine` | Shared validation contracts and replayable timeline operations at 30,000 ticks per second |
| `packages/media-engine` and `packages/ai-engine` | FFmpeg/FFprobe operations, AI provider adapters and edit-plan validation |

MongoDB stores projects and job metadata. Redis backs the job queues. In the single-host configuration, the API and worker share a persistent media volume.

## Local setup

Prerequisites are Node.js 22, npm, MongoDB 7, Redis 7, and FFmpeg/FFprobe. Use an FFmpeg build with `libass` for styled caption export. The stock Homebrew FFmpeg build may omit `libass`; FrameNex detects that capability and still exports plain media, while the optional timed-highlight unit test is skipped. The GitHub CI Ubuntu image installs FFmpeg with the caption filter available.

```sh
cp -n .env.example .env
```

Set `JWT_SECRET` in `.env` to a unique random value. If MongoDB or Redis use non-default ports, set `MONGODB_URI` and `REDIS_URL` there as well. Then install, build, and start the application.

```sh
npm ci
npm run build
npm run dev
```

Open [the web app](http://localhost:3000) to create an account. The API [readiness endpoint](http://localhost:4000/readyz) reports database and queue connectivity.

For optional local Whisper, speech synthesis, model and stock integrations, see the [provider guide](PROVIDER_SETUP.md). To run the workspace tests after building, use `npm test`. CI defines the live API, worker, and Chromium checks.

## Hosting

Use the [deployment guide](DEPLOYMENT.md) for the single-host Docker Compose configuration, HTTPS settings, persistent storage, and free-tier constraints. The native local stack has passed live acceptance. Container startup and public HTTPS remain unverified.
