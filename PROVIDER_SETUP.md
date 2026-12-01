# FrameNex AI — Provider Setup Guide

FrameNex AI is engineered to run end-to-end **locally with zero paid subscriptions**. External providers enhance capabilities when configured in `.env`.

## Core Local Stack (Required for Full Local Execution)
- **Node.js 20+** (verified on v26.0.0 arm64)
- **MongoDB 7.x** (`mongodb://127.0.0.1:27017/framenex_ai`)
- **Redis 7.x** (`redis://127.0.0.1:6379`)
- **FFmpeg & FFprobe** (Homebrew `ffmpeg` includes `h264_videotoolbox` for Apple Silicon M1 acceleration)

## Optional AI & Media Providers

| Capability | Env Variables | Built-in Free/Local Mode |
| --- | --- | --- |
| **LLM (AI Director & Copilot)** | `GROQ_API_KEY`, `OPENAI_API_KEY`, or `OLLAMA_BASE_URL` | Deterministic local intent & rule planner (`heuristic` mode) + free local `Ollama` support |
| **Speech-to-Text (Captions)** | `GROQ_API_KEY` (Whisper), `OPENAI_API_KEY`, or `WHISPER_BIN_PATH` | Silence-segmented transcript alignment fallback when no STT provider is configured |
| **Text-to-Speech (Narration)** | `ELEVENLABS_API_KEY` + `ELEVENLABS_VOICE_ID`, or `OPENAI_API_KEY` | macOS built-in `/usr/bin/say` converted via FFmpeg to WAV/AAC (`macos_say` adapter) |
| **Stock Footage & Photos** | `PEXELS_API_KEY`, `PIXABAY_API_KEY` | Procedural kinetic typography & animated gradient/canvas scene generator via FFmpeg |
| **Generative Video / Image** | `REPLICATE_API_TOKEN`, `RUNWAY_API_KEY` | Marked as `Requires Provider Configuration` in UI; never simulated |
| **Authentication** | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | Built-in secure JWT + scrypt authentication |
| **Object Storage** | `STORAGE_DRIVER=s3`, `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Local filesystem storage adapter (`STORAGE_DRIVER=local`) |

## AI Director structured editing

Set `AI_LLM_PROVIDER` to `groq`, `openai`, `gemini`, `ollama`, `local`, or `heuristic`. Gemini requires a configured key and model ID. Ollama and OpenAI-compatible local adapters accept loopback addresses only. Hosted models receive the instruction and bounded project text context, which can include transcript excerpts and recent conversation. The configured model and the actual provider used are reported separately. Invalid model output can trigger one correction, after which the deterministic planner is identified explicitly.

Provider contracts: [Gemini Generate Content](https://aistudio.google.com/api-reference/generate-content), [Ollama OpenAI compatibility](https://docs.ollama.com/api/openai-compatibility).
