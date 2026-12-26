'use client';

import Link from 'next/link';
import { useState } from 'react';
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  Cpu,
  Film,
  Layers,
  Lock,
  Mic,
  Play,
  Scissors,
  ShieldCheck,
  Sparkles,
  Wand2,
} from 'lucide-react';
import { BrandLogo } from '@/components/Logo';
import { ThemeToggle } from '@/components/ThemeToggle';

const DEMO_MODES = {
  autopilot: {
    label: '1. Upload & Instruct AI',
    prompt: '“Remove unnecessary pauses, add yellow subtitles, clean my voice, and make it cinematic.”',
    operations: [
      'FFmpeg silencedetect → ripple-cut 4 pauses (-6.2s dead air)',
      'Audio filter → afftdn noise reduction + -16 LUFS loudnorm',
      'Caption Track → synchronized ASS subtitles (#FACC15)',
      'Color Grade → Cinematic Teal & Amber + fade transitions',
    ],
  },
  prompt: {
    label: '2. Prompt to Video',
    prompt: '“Create a 30-second motivational video about discipline with narration and captions.”',
    operations: [
      'AI Director → 5-scene structured script & storyboard (30.0s)',
      'TTS Engine → spoken narration WAV synthesized per scene',
      'Audio Bed → harmonic ambient music track at 18% mix',
      'Timeline Assembly → editable video, narration, music & caption tracks',
    ],
  },
  manual: {
    label: '3. Pro Multi-Track Editor',
    prompt: 'Frame-accurate 30,000 ticks/sec non-destructive timeline with undo & version snapshots.',
    operations: [
      'Split, trim, reorder, ripple delete & speed scaling (0.25x–4x)',
      'Track lock, mute, solo, visibility & per-clip audio envelopes',
      'AI Time Machine → compare & restore any timeline snapshot',
      'Hardware-accelerated export (h264_videotoolbox / libx264) + QA audit',
    ],
  },
} as const;

export default function LandingPage() {
  const [activeMode, setActiveMode] = useState<keyof typeof DEMO_MODES>('autopilot');
  const currentDemo = DEMO_MODES[activeMode];

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Header */}
      <header className="sticky top-0 z-40 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6">
          <BrandLogo />
          <nav className="hidden items-center gap-6 text-sm text-[var(--text-secondary)] md:flex">
            <a href="#workflow" className="hover:text-[var(--text-primary)] transition-colors">
              Workflow
            </a>
            <a href="#features" className="hover:text-[var(--text-primary)] transition-colors">
              Studio
            </a>
            <a href="#security" className="hover:text-[var(--text-primary)] transition-colors">
              Architecture
            </a>
            <a href="#faq" className="hover:text-[var(--text-primary)] transition-colors">
              FAQ
            </a>
          </nav>
          <div className="flex items-center gap-2.5">
            <ThemeToggle />
            <Link
              href="/auth?mode=login"
              className="hidden rounded-lg border border-[var(--border-subtle)] px-3.5 py-2 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-elevated)] sm:inline-flex whitespace-nowrap"
            >
              Sign in
            </Link>
            <Link
              href="/auth?mode=register"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white hover:bg-[var(--accent-hover)] transition-colors"
            >
              Get started
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </header>

      {/* Hero */}
      <section className="mx-auto max-w-7xl px-4 pt-16 pb-20 sm:px-6 lg:pt-24">
        <div className="mx-auto max-w-3xl text-center">
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)]">
            <Sparkles className="h-3.5 w-3.5 text-[var(--accent-hover)]" />
            Non-Destructive AI Video Production Platform
          </div>
          <h1 className="text-4xl font-semibold tracking-tight sm:text-6xl">
            Your imagination.{' '}
            <span className="text-[var(--accent-hover)]">AI handles the editing.</span>
          </h1>
          <p className="mt-6 text-base leading-relaxed text-[var(--text-secondary)] sm:text-lg">
            Upload raw footage and edit through natural-language instructions, generate complete narrated
            videos from a prompt, or take frame-accurate control inside a professional multi-track timeline.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/auth?mode=register"
              className="inline-flex items-center gap-2 rounded-xl bg-[var(--accent)] px-6 py-3 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] transition-colors"
            >
              Open Studio Workspace
              <ArrowRight className="h-4 w-4" />
            </Link>
            <a
              href="#workflow"
              className="inline-flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-6 py-3 text-sm font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors"
            >
              <Play className="h-4 w-4 text-[var(--cyan)]" />
              See How It Works
            </a>
          </div>
        </div>

        {/* Interactive Studio Preview */}
        <div className="mt-14 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4 sm:p-6 shadow-2xl">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-4">
            <div className="flex flex-wrap gap-2">
              {(Object.keys(DEMO_MODES) as Array<keyof typeof DEMO_MODES>).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setActiveMode(key)}
                  className={`rounded-lg px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer ${
                    activeMode === key
                      ? 'bg-[var(--accent)] text-white'
                      : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {DEMO_MODES[key].label}
                </button>
              ))}
            </div>
            <span className="text-xs font-mono text-[var(--text-muted)]">
              30,000 ticks/sec • Non-Destructive Engine
            </span>
          </div>

          <div className="mt-5 grid gap-6 lg:grid-cols-12">
            {/* Simulated Timeline Preview */}
            <div className="lg:col-span-7 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4">
              <div className="mb-3 flex items-center justify-between text-xs text-[var(--text-muted)]">
                <span>PREVIEW MONITOR (16:9 • 1080p)</span>
                <span className="font-mono text-[var(--cyan)]">00:00:12:14</span>
              </div>
              <div className="relative flex aspect-video flex-col items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[#0E0E14] p-6 text-center">
                <Film className="mb-3 h-10 w-10 text-[var(--accent-hover)]" />
                <p className="max-w-md text-sm font-medium text-white">{currentDemo.prompt}</p>
                <div className="mt-4 rounded bg-black/75 px-3 py-1 text-xs font-semibold text-yellow-300">
                  Synchronized Caption Track Preview
                </div>
              </div>
              <div className="mt-4 space-y-2">
                {['V1 Primary Video', 'C1 Captions', 'A1 Voice / Narration', 'A2 Music Bed'].map((track, idx) => (
                  <div key={track} className="flex items-center gap-2 text-xs">
                    <span className="w-32 truncate text-[var(--text-muted)]">{track}</span>
                    <div className="h-6 flex-1 rounded bg-[var(--bg-elevated)] p-0.5 flex gap-1">
                      <div
                        className="h-full rounded"
                        style={{
                          width: idx === 3 ? '90%' : idx === 1 ? '65%' : '45%',
                          backgroundColor:
                            idx === 0 ? '#6366F1' : idx === 1 ? '#EAB308' : idx === 2 ? '#0EA5E9' : '#22C55E',
                          opacity: 0.78,
                        }}
                      />
                      {idx === 0 && <div className="h-full w-1/3 rounded bg-[#818CF8]/80" />}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Execution Plan */}
            <div className="lg:col-span-5 flex flex-col justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5">
              <div>
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--accent-hover)]">
                  <Bot className="h-4 w-4" />
                  Validated AI & FFmpeg Execution
                </div>
                <p className="mt-2 text-sm text-[var(--text-secondary)]">
                  Every instruction compiles into deterministic timeline operations—never mutating your
                  original media files.
                </p>
                <ul className="mt-4 space-y-3">
                  {currentDemo.operations.map((op) => (
                    <li key={op} className="flex items-start gap-2.5 text-sm">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--success)]" />
                      <span>{op}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="mt-6 border-t border-[var(--border-subtle)] pt-4 flex items-center justify-between text-xs text-[var(--text-muted)]">
                <span>Supports English, Hindi & Hinglish</span>
                <Link href="/auth?mode=register" className="text-[var(--accent-hover)] font-medium hover:underline">
                  Try in Editor →
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* How It Works */}
      <section id="workflow" className="border-t border-[var(--border-subtle)] bg-[var(--bg-panel)] py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="max-w-2xl">
            <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">
              Three ways to produce, one unified timeline engine
            </h2>
            <p className="mt-3 text-sm text-[var(--text-secondary)]">
              Whether you have zero editing experience or prefer manual razor cuts, every mode outputs the
              same editable non-destructive timeline.
            </p>
          </div>
          <div className="mt-10 grid gap-5 md:grid-cols-3">
            {[
              {
                icon: Wand2,
                title: 'AI Autopilot & Copilot',
                desc: 'Upload raw clips and instruct the AI Director in English, Hindi, or Hinglish. Review the operation plan or apply directly with checkpoint undo.',
              },
              {
                icon: Sparkles,
                title: 'Prompt-to-Video Studio',
                desc: 'Enter a topic and target duration to generate a script, storyboard scenes, TTS voiceover, ambient music bed, and synced captions.',
              },
              {
                icon: Scissors,
                title: 'Nonlinear Multi-Track Editor',
                desc: 'Trim, split, reorder, ripple delete, inspect waveforms, adjust color presets, export SRT/VTT, and render real MP4/WebM/MP3 via FFmpeg.',
              },
            ].map((item) => (
              <div
                key={item.title}
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-6"
              >
                <item.icon className="h-6 w-6 text-[var(--accent-hover)]" />
                <h3 className="mt-4 text-base font-semibold">{item.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">{item.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Feature Showcase & Use Cases */}
      <section id="features" className="mx-auto max-w-7xl px-4 py-20 sm:px-6">
        <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">Built for creators and teams</h2>
        <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {[
            {
              icon: Mic,
              title: 'Audio Cleanup & Ducking',
              desc: 'FFmpeg afftdn noise reduction, -16 LUFS broadcast normalization, fade envelopes, and background music balancing.',
            },
            {
              icon: Layers,
              title: 'Caption & Subtitle Studio',
              desc: 'Speech-to-text transcription adapters, word/sentence editing, ASS burned-in captions, and SRT/VTT export.',
            },
            {
              icon: Film,
              title: 'Shorts & Reels Extraction',
              desc: 'Turn long recordings into multiple editable 9:16 vertical clips with carried-over synchronized captions.',
            },
            {
              icon: Bot,
              title: 'AI Time Machine',
              desc: 'Every manual or AI edit creates a version snapshot so you can restore earlier cuts without losing newer changes.',
            },
            {
              icon: Cpu,
              title: 'Apple Silicon & Worker Queues',
              desc: 'Heavy media transcoding runs asynchronously in BullMQ workers with VideoToolbox hardware acceleration when available.',
            },
            {
              icon: ShieldCheck,
              title: 'Deterministic Export QA',
              desc: 'Every export undergoes FFprobe duration, resolution, black-frame, and peak loudness verification.',
            },
          ].map((f) => (
            <div key={f.title} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5">
              <f.icon className="h-5 w-5 text-[var(--cyan)]" />
              <h3 className="mt-3 text-sm font-semibold">{f.title}</h3>
              <p className="mt-1.5 text-sm text-[var(--text-secondary)]">{f.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Security & Architecture */}
      <section id="security" className="border-t border-[var(--border-subtle)] bg-[var(--bg-panel)] py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--success)]">
              <Lock className="h-4 w-4" />
              Security-First Media Pipeline
            </div>
            <h2 className="mt-2 text-2xl font-semibold">Your originals stay private and untouched</h2>
            <p className="mt-2 text-sm text-[var(--text-secondary)]">
              Uploads are validated by magic bytes and FFprobe, isolated per user workspace, and processed
              without shell interpolation. AI assistants emit strictly schema-validated timeline operations.
            </p>
          </div>
          <Link
            href="/auth?mode=register"
            className="shrink-0 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-5 py-3 text-sm font-medium hover:bg-[var(--bg-hover)] transition-colors"
          >
            Create Free Local Account
          </Link>
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className="mx-auto max-w-4xl px-4 py-20 sm:px-6">
        <h2 className="text-2xl font-semibold tracking-tight">Frequently Asked Questions</h2>
        <div className="mt-8 space-y-3">
          {[
            {
              q: 'Does FrameNex AI overwrite my uploaded video files?',
              a: 'No. Original uploaded media is stored immutably. All trims, splits, speed adjustments, color grades, and captions are represented non-destructively in the timeline and applied only during preview or export.',
            },
            {
              q: 'Do I need paid AI API keys to run FrameNex AI?',
              a: 'No. Core editing, silence detection, audio cleanup, deterministic AI editing plans, macOS spoken narration, and FFmpeg exports run locally without paid subscriptions. Optional Groq, OpenAI, or ElevenLabs keys can be configured in .env for cloud LLM/STT/TTS.',
            },
            {
              q: 'What is the difference between Prompt-to-Video composition and generative AI video?',
              a: 'By default, Prompt-to-Video composes original editable timelines using scripted scenes, TTS narration, synthesized ambient music, and captions. External generative diffusion video providers are clearly separated and marked as requiring provider configuration.',
            },
          ].map((item) => (
            <details
              key={item.q}
              className="group rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4"
            >
              <summary className="cursor-pointer list-none font-medium text-sm flex items-center justify-between">
                <span>{item.q}</span>
                <span className="text-[var(--text-muted)] group-open:rotate-45 transition-transform">+</span>
              </summary>
              <p className="mt-3 text-sm text-[var(--text-secondary)] leading-relaxed">{item.a}</p>
            </details>
          ))}
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-[var(--border-subtle)] bg-[var(--bg-panel)] py-10">
        <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-4 px-4 sm:flex-row sm:items-center sm:px-6 text-xs text-[var(--text-muted)]">
          <div>
            <p className="font-semibold text-[var(--text-primary)]">FrameNex AI</p>
            <p className="mt-1">Your imagination. AI handles the editing.</p>
          </div>
          <div className="flex gap-5">
            <Link href="/legal/privacy" className="hover:text-[var(--text-primary)]">
              Privacy Policy (Legal Review Draft)
            </Link>
            <Link href="/legal/terms" className="hover:text-[var(--text-primary)]">
              Terms of Service (Legal Review Draft)
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
