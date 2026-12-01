# Repository audit

Audit date: 2026-12-01. Baseline: `a83ee2e` on `main`. Git initially reported a clean worktree, but a required storage source file was ignored. Findings below distinguish source observations from runtime checks.

| Severity | Finding | Evidence and impact |
| --- | --- | --- |
| Critical | Predictable production JWT signing secret | API configuration defaulted to a public development value. Production startup accepted that default. |
| High | Required source missing from Git | `git check-ignore` identified the unanchored storage ignore rule. The API and worker depend on the local storage adapter, which was present on this machine. |
| High | Session bearer tokens in URLs | REST middleware accepts query bearer tokens and the Socket.IO handshake accepts query tokens. Browser media URLs use those tokens. Logged URLs can expose a reusable session. |
| High | Chunked ingestion has incomplete authorization and integrity | The completion handler accepts a project ID without the ownership check used by direct upload. The code also lacks a manifest, expected digest, total-byte enforcement and quota accounting on this path. |
| High | Timeline update races | Manual and AI paths can read and save independently, and snapshot and project writes are separate. Revision conflicts and partial failures need a common policy. |
| High | Source timing treated as sequence timing | AI caption and silence inputs are flat lists. The Director applies them to timeline coordinates without a per-clip source mapping. |
| Medium | Preview composition diverges from export | Preview selects one active visual clip, while the media engine builds a filter graph for export. Layering and transition parity need rendered fixtures. |
| Medium | Provider and storage capability ambiguity | Speech activity fallback differs from transcription. The configured storage driver is not wired to an S3 implementation. |
| Medium | Incomplete range validation | The streaming route accepted malformed ranges and could construct invalid stream bounds. |
| Medium | Limited independent test coverage | Existing package tests do not exercise database authorization, uploads, worker recovery, or browser parity. |
| Low | Responsive layout and accessibility pending | The brief reports clipping at 769×705. No browser reproduction was available in this run. |

## Build

Direct TypeScript CLI compilation passed for all four packages and both Node apps with the local storage adapter present. Web typecheck and Next.js production build passed. Direct CLIs were used to respect the repository's shell restriction.

## Package tests

Eight tests passed through the Node test runner. The suite included a real procedural render and output QA.

## Acceptance A–H

The harness generated a real FFmpeg fixture, then failed at its first API fetch with localhost networking denied (EPERM). Redis probing was also denied. The MongoDB shell executable was unavailable. No acceptance workflow was independently verified.

## Benchmark

ARM64, eight logical CPUs, 8 GiB RAM, 62 GiB available disk. Node v26.13.1, npm 11.20.0, FFmpeg and FFprobe 9.1. The baseline run measured 355.21 ms for 300 timeline operations and 949 ms for a five-second 720p libx264 render (14,831 bytes). FFmpeg advertised VideoToolbox. The measured render used libx264. API latency was unavailable.

## Phase 1 follow-up

Scoped media grants, upload manifests and checksum assembly, bounded chunks, quota checks, timeline revision conflicts, and asset-scoped AI timing were implemented after checkpoint `13b6a02`. Verification includes local regression tests and production compilation. Live acceptance, database quota contention, socket authorization, and browser playback are still unverified in this sandbox. See [CONTINUATION.md](CONTINUATION.md) for remaining issues.
