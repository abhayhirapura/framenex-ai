# Changelog

## 0.1.0 — Initial End-to-End Platform Milestone
- Monorepo setup (`@framenex/shared`, `@framenex/timeline-engine`, `@framenex/media-engine`, `@framenex/ai-engine`, `@framenex/api`, `@framenex/worker`, `@framenex/web`).
- Integer tick-based non-destructive timeline engine (`30,000 ticks/s`), undo/redo, AI Time Machine version snapshots.
- FFmpeg/FFprobe media engine with Apple Silicon `h264_videotoolbox` auto-detection, `libx264` fallback, silence/scene detection, waveform peaks, ASS burned-in captions, and deterministic QA auditing.
- Provider-independent AI Director (Groq/OpenAI/Deterministic multilingual planner for English, Hindi, Hinglish), macOS `say` / cloud TTS, and Prompt-to-Video + Shorts extraction pipelines.
- Next.js App Router studio UI with landing page, auth, onboarding, dashboard, multi-track nonlinear editor, AI Copilot, Caption Studio, Export Center, and Admin monitor.
