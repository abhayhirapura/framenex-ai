# FrameNex AI — Engineering Benchmarks

## Independent run on December 1, 2026

The benchmark measured 355.21 ms for 300 timeline operations and 949 ms for a five-second 720p libx264 render (14,831 bytes). FFmpeg reported VideoToolbox availability. API latency was unavailable. Numbers below predate this run.

Measured locally on **Apple Silicon MacBook Air M1** (`arm64`, 8 cores, Node.js `v26.13.1`, FFmpeg `9.1`, MongoDB `7.0.34`, Redis `8.12.0`).

| Benchmark | Measured Result | Notes |
| --- | --- | --- |
| **300 Timeline Operations** (`ADD_CLIP` + `UPDATE_CLIP_COLOR` + `MOVE_CLIP`) | **74.54 ms** | Pure deterministic `@framenex/timeline-engine` |
| **5s 720p MP4 Render** (`h264_videotoolbox`) | **653 ms** | Apple Silicon hardware-accelerated encode (`18,286` bytes) |
| **6s Video Upload + Magic-Byte + FFprobe** | **73–86 ms** | Local storage adapter + FFprobe metadata extraction |
| **5s Manual Edit MP4 Export (End-to-End BullMQ)** | **721–776 ms** | Includes queue pickup, FFmpeg render, and QA audit |
| **API `/health` Latency** | **36.97 ms** | Includes live Redis `PING`, MongoDB check, FFmpeg check |

*Script:* `node scripts/benchmark.mjs`
