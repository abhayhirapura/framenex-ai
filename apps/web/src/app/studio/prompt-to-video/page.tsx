'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import React, { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { ArrowLeft, Info, Loader2, Sparkles } from 'lucide-react';
import { BrandLogo } from '@/components/Logo';
import { ThemeToggle } from '@/components/ThemeToggle';
import { API_BASE, apiFetch, getStoredToken } from '@/lib/api';

export default function PromptToVideoStudioPage() {
  const router = useRouter();
  const [prompt, setPrompt] = useState(
    'Create a thirty-second motivational video about discipline with narration and captions.'
  );
  const [durationSeconds, setDurationSeconds] = useState(30);
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '9:16' | '1:1' | '4:5'>('16:9');
  const [style, setStyle] = useState('motivational');
  const [language, setLanguage] = useState<'en' | 'hi' | 'hinglish'>('en');
  const [includeVoiceover, setIncludeVoiceover] = useState(true);
  const [includeMusic, setIncludeMusic] = useState(true);
  const [job, setJob] = useState<{ _id: string; status: string; progress: number; stage: string } | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      router.push('/auth?mode=login');
      return;
    }
    const socket = io(API_BASE, { auth: { token } });
    socket.on('job:progress', (updated: any) => {
      setJob((curr) => (curr && curr._id === updated._id ? updated : curr));
    });
    return () => {
      socket.disconnect();
    };
  }, [router]);

  useEffect(() => {
    if (!job || job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') return;
    const timer = setInterval(async () => {
      try {
        const res = await apiFetch<{ job: any }>(`/api/jobs/${job._id}`);
        setJob(res.job);
      } catch {
        // ignore poll glitch
      }
    }, 1500);
    return () => clearInterval(timer);
  }, [job]);

  async function handleGenerate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ project: { _id: string }; job: any }>('/api/ai/prompt-to-video', {
        method: 'POST',
        body: JSON.stringify({
          prompt,
          durationSeconds,
          aspectRatio,
          style,
          language,
          includeVoiceover,
          includeMusic,
        }),
      });
      setProjectId(res.project._id);
      setJob(res.job);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to start generation');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <header className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-6 py-3.5">
        <div className="flex items-center gap-4">
          <Link href="/dashboard" className="text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1">
            <ArrowLeft className="h-4 w-4" />
            Dashboard
          </Link>
          <BrandLogo href="/dashboard" />
        </div>
        <ThemeToggle />
      </header>

      <main className="mx-auto max-w-3xl px-4 py-10 space-y-6">
        <div>
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--cyan)]">
            <Sparkles className="h-4 w-4" />
            Prompt-to-Video Studio
          </div>
          <h1 className="mt-1.5 text-2xl font-semibold">Generate an editable multi-track video from text</h1>
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3 text-xs text-[var(--text-secondary)]">
            <Info className="h-4 w-4 shrink-0 text-[var(--cyan)] mt-0.5" />
            <span>
              Composes an editable timeline with scripted scenes, spoken TTS narration, synthesized ambient
              music bed, and synchronized captions. External generative diffusion models (Runway/Replicate)
              are separate provider-configured integrations.
            </span>
          </div>
        </div>

        {error && (
          <div role="alert" className="rounded-lg border border-[var(--danger)]/40 bg-[var(--danger)]/10 p-3 text-sm text-[var(--danger)]">
            {error}
          </div>
        )}

        <form onSubmit={handleGenerate} className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-6 space-y-5">
          <div>
            <label htmlFor="ptv-prompt" className="block text-sm font-medium mb-1.5">
              Video Prompt / Topic
            </label>
            <textarea
              id="ptv-prompt"
              rows={4}
              required
              minLength={5}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-sm"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label htmlFor="ptv-dur" className="block text-xs font-medium mb-1">Duration (sec)</label>
              <input
                id="ptv-dur"
                type="number"
                min={10}
                max={180}
                value={durationSeconds}
                onChange={(e) => setDurationSeconds(Number(e.target.value))}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="ptv-aspect" className="block text-xs font-medium mb-1">Aspect Ratio</label>
              <select
                id="ptv-aspect"
                value={aspectRatio}
                onChange={(e) => setAspectRatio(e.target.value as any)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              >
                <option value="16:9">16:9 YouTube</option>
                <option value="9:16">9:16 Shorts / Reels</option>
                <option value="1:1">1:1 Square</option>
                <option value="4:5">4:5 Portrait</option>
              </select>
            </div>
            <div>
              <label htmlFor="ptv-style" className="block text-xs font-medium mb-1">Style</label>
              <select
                id="ptv-style"
                value={style}
                onChange={(e) => setStyle(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm capitalize"
              >
                {['motivational', 'cinematic', 'educational', 'documentary', 'professional', 'minimalist', 'corporate'].map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="ptv-lang" className="block text-xs font-medium mb-1">Language</label>
              <select
                id="ptv-lang"
                value={language}
                onChange={(e) => setLanguage(e.target.value as any)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              >
                <option value="en">English</option>
                <option value="hi">Hindi</option>
                <option value="hinglish">Hinglish</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap gap-6 text-sm">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={includeVoiceover} onChange={(e) => setIncludeVoiceover(e.target.checked)} />
              <span>Generate AI Voiceover Narration</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={includeMusic} onChange={(e) => setIncludeMusic(e.target.checked)} />
              <span>Add Ambient Music Bed</span>
            </label>
          </div>

          <button
            type="submit"
            disabled={submitting || (job !== null && job.status === 'active')}
            className="inline-flex items-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-60 cursor-pointer"
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            Generate Video Timeline
          </button>
        </form>

        {job && (
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5 space-y-3">
            <div className="flex items-center justify-between text-sm">
              <span className="font-semibold">Assembly Status: {job.status.toUpperCase()}</span>
              <span className="font-mono text-xs text-[var(--cyan)]">{job.progress}%</span>
            </div>
            <div className="h-2 rounded-full bg-[var(--bg-canvas)] overflow-hidden">
              <div className="h-full bg-[var(--accent)] transition-all" style={{ width: `${job.progress}%` }} />
            </div>
            <p className="text-xs text-[var(--text-secondary)]">{job.stage}</p>

            {job.status === 'completed' && projectId && (
              <div className="pt-2">
                <Link
                  href={`/editor/${projectId}`}
                  className="inline-flex items-center gap-2 rounded-lg bg-[var(--success)] px-4 py-2 text-xs font-semibold text-black"
                >
                  Open Timeline in Editor & Export →
                </Link>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
