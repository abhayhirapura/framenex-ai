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

## Native local Whisper

Set `AI_STT_PROVIDER=local_whisper`, `WHISPER_BIN_PATH` to the installed `whisper-cli` binary and `WHISPER_MODEL_PATH` to a compatible GGML model. FrameNex prepares 16 kHz mono PCM audio with FFmpeg, reads the native JSON output, and removes temporary files. The native integration currently accepts source durations up to one hour and applies conversion and inference timeouts. The existing stdout adapter remains available with only `WHISPER_BIN_PATH` configured. Local model execution remains unverified until both binary and model are available. [whisper.cpp documentation](https://github.com/ggml-org/whisper.cpp)

## Optional local semantic footage search

Set `FRAMENEX_EMBEDDING_URL` to an Ollama origin on loopback and `FRAMENEX_EMBEDDING_MODEL` to an installed local embedding model. Keep cloud model routing disabled on the local server when working with private transcripts. Search sends the query and up to 96 bounded transcript excerpts to the configured local endpoint. If unavailable, the editor uses and labels transcript word matches. [Ollama embedding API](https://docs.ollama.com/api/embed)

## Local vision and optional stock

Set `FRAMENEX_VISION_URL` to your loopback-only Ollama origin and `FRAMENEX_VISION_MODEL` to an installed local image-capable model with JSON output. Configure local model routing to keep private footage on the host. The worker sends up to three small JPEG frames and records model-generated descriptions, coarse scene labels and object names. [Ollama vision API](https://docs.ollama.com/capabilities/vision)

Set `PEXELS_API_KEY` in the worker environment to enable the studio's optional stock search. Only an explicit stock request sends storyboard-derived scene search terms. Imported clips are verified and retain contributor attribution and a source page. [Pexels API documentation](https://www.pexels.com/api/documentation/) · [Pexels license](https://www.pexels.com/license/)

### Offline eSpeak NG

Install eSpeak NG on the worker host. Local-only speech tries macOS say and falls back to eSpeak NG by default. Set `AI_TTS_PROVIDER=espeak_ng` to select it directly and `ESPEAK_NG_PATH` when the binary is outside PATH. The worker will reject missing or zero-duration audio. The worker container includes the eSpeak NG package.

### Local foreground helper on macOS

Build `scripts/foreground-vision.swift` with the macOS Swift toolchain and configure its absolute executable path as `FOREGROUND_VISION_BIN` for the API and workers servicing thumbnail jobs. The helper requires macOS 14 or later and a functioning Vision model runtime. Requests fail explicitly when the provider is unavailable or the PNG contains no usable alpha. [Apple Vision foreground mask API](https://developer.apple.com/documentation/vision/vngenerateforegroundinstancemaskrequest)

### Offline ONNX foreground rendering

Configure the API and thumbnail workers with absolute paths in `FOREGROUND_ONNX_PYTHON`, `FOREGROUND_ONNX_SCRIPT` (the repository’s `scripts/foreground-onnx.py`), and `FOREGROUND_ONNX_MODEL`. The Python environment requires onnxruntime, numpy, and Pillow. The tested U²-Net model is the U2NETP release with published MD5 `8e83ca70e441ab06c318d82300c84806`. Model files are provisioned ahead of time and are never downloaded by the worker. [U2NETP model configuration](https://github.com/danielgatis/rembg/blob/main/rembg/sessions/u2netp.py)

### Avatar Studio

Set `HEYGEN_GENERATION_ENABLED=true`, `HEYGEN_API_KEY`, `HEYGEN_ALLOWED_ACCOUNT_IDS` (comma-separated account IDs), and `HEYGEN_AVATAR_PROFILES` (JSON array with `id`, `label`, `avatarId`, and `voiceId`). Configure both API and worker. The studio requires explicit consent and sends scripts to HeyGen only after submission. Cancellation stops FrameNex processing and import. Remote cancellation and billing remain governed by the configured provider. No live request was made in the development environment.

### Apple Silicon Whisper verification

Native inference was verified using whisper.cpp 1.9.6 and the public multilingual Whisper Base model, SHA-1 `465707469ff3a37a2b9b8d8f89f2f99de7299dac`. Set `WHISPER_BIN_PATH` and `WHISPER_MODEL_PATH` on the worker. `WHISPER_CPU_ONLY=true` disables GPU initialization when the environment restricts device access. English worked in the local fixture. Accurate Hindi, Hinglish, and live job behavior require further evaluation.

## Local structured AI Director

For a loopback llama.cpp server with a compatible instruct model, set `AI_LLM_PROVIDER=local`, `LOCAL_LLM_BASE_URL` to the server origin, and `LOCAL_LLM_MODEL` to its model alias. Enable `LOCAL_LLM_JSON_SCHEMA=true` if the server supports OpenAI-compatible JSON Schema response formatting. The Director constrains tool names and valid timeline references and validates the returned plan before execution. The option is off by default for compatibility.

The local smoke test used Qwen2.5-0.5B-Instruct Q4_K_M with llama.cpp. The model generated a 9:16 canvas resize and the validated executor applied it. This test covers one English instruction on an empty timeline. Broader language coverage and multi-step creative quality remain open.
