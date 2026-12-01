# FrameNex AI — Known Issues & Limitations

1. **Speech-to-Text without Cloud/Local Whisper**: When `GROQ_API_KEY`, `OPENAI_API_KEY`, and `WHISPER_BIN_PATH` are all unset, transcription falls back transparently to `speech_activity_fallback` (FFmpeg `silencedetect` speech interval segmentation with editable placeholder caption segments) rather than fabricating words.
2. **External Generative Video / Avatar Models**: Runway, Replicate, Pexels, Pixabay, ElevenLabs, and Clerk require external credentials in `.env` and are clearly marked `Requires Provider Configuration`.
3. **Browser Live Preview Transitions**: Timeline preview renders real video/audio sync, color filter previews, procedural scenes, and synced overlays; crossfade/wipe transitions are rendered cleanly in final FFmpeg exports.
4. **Dockerfiles**: `infrastructure/docker-compose.yml` is provided; container image builds (`Dockerfile.api`, `Dockerfile.worker`, `Dockerfile.web`) are left as light templates if deploying to Docker instead of running directly on Apple Silicon macOS.
