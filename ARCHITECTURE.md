# FrameNex AI — System Architecture

> **Tagline:** *Your imagination. AI handles the editing.*

## 1. High-Level Architecture Overview

FrameNex AI uses a modular TypeScript monorepo built around a shared, deterministic, frame-accurate **Non-Destructive Timeline Engine** (`@framenex/timeline-engine`), a **Media Processing Engine** (`@framenex/media-engine`) backed by FFmpeg/FFprobe (with Apple Silicon `h264_videotoolbox` acceleration when available), and a provider-independent **AI Orchestration Engine** (`@framenex/ai-engine`).

```mermaid
flowchart TB
    subgraph Client["apps/web (Next.js App Router + React + Canvas/WebAudio)"]
        UI[Studio Workspace & Timeline UI]
        Zustand[Zustand + Operation History]
        WorkerClient[Socket.IO Real-Time Client]
    end

    subgraph API["apps/api (Express + TypeScript + REST + OpenAPI)"]
        Auth[Auth & RBAC Middleware]
        Routes[Projects / Media / Timeline / AI / Export / Admin]
        Upload[Multipart & Chunked Media Upload]
        SocketSrv[Socket.IO Gateway]
    end

    subgraph Worker["apps/worker (BullMQ Background Processors)"]
        IngestQ[media-ingest: FFprobe, Thumbnails, Proxies]
        AnalyzeQ[media-analyze: Silence, Scenes, Transcripts]
        AIQ[ai-orchestrate: Edit Plan & Prompt-to-Video]
        RenderQ[render-export: Timeline -> FFmpeg MP4/WebM/SRT]
    end

    subgraph Packages["Shared Workspace Packages"]
        Shared["@framenex/shared (Zod Schemas, Types, Error Codes)"]
        Timeline["@framenex/timeline-engine (Tick-Based Non-Destructive Engine)"]
        Media["@framenex/media-engine (Safe FFmpeg/FFprobe Wrapper & QA)"]
        AI["@framenex/ai-engine (Director, Tool Schemas, Provider Adapters)"]
    end

    subgraph Infra["Infrastructure & Storage"]
        Mongo[(MongoDB 7.x)]
        Redis[(Redis + BullMQ)]
        Storage[(Local Filesystem / S3 Adapter)]
    end

    UI --> Routes
    UI --> Upload
    WorkerClient <--> SocketSrv
    Routes --> Mongo
    Routes --> Redis
    Routes --> Storage
    Redis --> Worker
    Worker --> Mongo
    Worker --> Storage
    Worker --> SocketSrv
    API --> Packages
    Worker --> Packages
    Client --> Timeline
    Client --> Shared
```

## 2. Core Architectural Boundaries

1. **API vs. Worker Separation**:
   - `apps/api` handles HTTP requests, JWT/Clerk authentication, tenant ownership checks, input validation (Zod), presigned/streaming uploads, and enqueuing BullMQ jobs.
   - `apps/api` **never** runs heavy FFmpeg transcodes or long-running AI pipelines in-process.
   - `apps/worker` consumes BullMQ queues (`media-ingest`, `media-analyze`, `render-export`, `ai-tasks`) with bounded concurrency (`WORKER_CONCURRENCY=2` default for Apple Silicon M1 thermal/memory safety), progress reporting over Redis Pub/Sub -> Socket.IO, cancellation checks, and cleanup of temp directories.

2. **Non-Destructive Tick-Based Timeline Engine (`@framenex/timeline-engine`)**:
   - **Timebase**: Integer **ticks** (`1 second = 30,000 ticks`, `TICKS_PER_SECOND = 30000`), which divides cleanly by 24, 25, 30, 50, 60, 100, and 1000 fps without IEEE-754 floating-point drift.
   - **Unified Editing Contract**: Both manual UI edits (trim, split, move, ripple delete, speed, volume, captions, color adjustments) and AI tool calls emit the exact same validated `TimelineOperation` commands.
   - **Deterministic Replay & Versioning**: Operations are reversible; every mutation produces an inverse operation for undo/redo and can snapshot a `TimelineVersion` for AI Time Machine comparison and restoration.
   - **Original Media Immutability**: Original uploaded media files are write-once in storage. All trims, cuts, filters, and burns happen purely at preview/render time via FFmpeg filter graphs compiled directly from the timeline state.

3. **Provider-Independent AI Orchestration (`@framenex/ai-engine`)**:
   - **Director + Specialist Modules**: Logical specialists (`Director`, `EditorAgent`, `AudioAgent`, `CaptionAgent`, `ScriptAgent`, `StoryboardAgent`, `QAAgent`) share a unified `LLMProvider` interface (`Groq`, `OpenAI`, `Ollama`, and a deterministic `RuleBasedFallback` when no external API key is configured so local testing and deterministic workflows always function).
   - **Strict Tool-Call Validation**: Every AI-proposed operation is validated against project ownership, media ownership, timeline bounds, source media duration, and parameter schemas before touching the timeline.
   - **Prompt-Injection Defense**: Uploaded transcripts, filenames, and metadata are passed as delimited untrusted data blocks, never concatenated as system instructions. LLMs never receive shell access.

4. **Storage & Security**:
   - Abstracted `StorageAdapter` supporting local disk (`LOCAL_STORAGE_PATH`) and S3-compatible object storage.
   - Path-traversal protection via canonical `path.resolve` containment checks and UUID storage keys.
   - Safe FFmpeg execution via `execFile` / `spawn` argument arrays (`shell: false`), never shell string interpolation.
   - Media signature validation via magic-byte inspection + `ffprobe` verification.

## 3. Apple Silicon (MacBook Air M1) Optimization Decisions

- **Bounded Worker Concurrency**: Default `WORKER_CONCURRENCY=2` avoids swapping on 8 GB / 16 GB unified memory machines.
- **Hardware-Accelerated Encoding**: `@framenex/media-engine` probes `ffmpeg -encoders` at startup and uses `h264_videotoolbox` when `VIDEO_ENCODER=auto|videotoolbox` is enabled and supported, automatically falling back to `libx264 -preset veryfast` if VideoToolbox fails or is unavailable (e.g. inside Linux Docker containers).
- **720p/540p Proxy Generation**: Optional low-bitrate editing proxies keep browser scrubbing instantaneous while final exports render from original full-resolution assets.
- **Zero Mandatory External Cloud Dependencies**: Runs locally on macOS with local MongoDB, local Redis, local filesystem storage, FFmpeg, and macOS `say` TTS adapter (when configured/available) plus pluggable cloud keys.
