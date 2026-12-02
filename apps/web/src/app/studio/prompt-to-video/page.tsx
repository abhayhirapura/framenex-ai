'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import React, { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { ArrowLeft, Info, Loader2, Sparkles } from 'lucide-react';
import { BrandLogo } from '@/components/Logo';
import { ThemeToggle } from '@/components/ThemeToggle';
import { API_BASE, apiFetch, getStoredToken } from '@/lib/api';

const treatment = {
  custom: { label: 'Custom video', style: 'motivational', ratio: '16:9', guidance: '' },
  product: { label: 'Product advertisement', style: 'professional', ratio: '9:16', guidance: 'Create a product advertisement with a hook, a demonstration, and a clear call to action. Use only supplied product claims and avoid invented testimonials or prices.' },
  faceless: { label: 'Faceless narration', style: 'documentary', ratio: '16:9', guidance: 'Create a faceless narrated video. Describe supporting footage, objects, diagrams and environments for each scene. Do not depend on a presenter or an on-camera host.' },
  lesson: { label: 'Educational lesson', style: 'educational', ratio: '16:9', guidance: 'Create a short lesson with a learning objective, a worked example and a recap. Use accessible language and identify any uncertainty about the supplied topic.' },
} as const;
type Treatment = keyof typeof treatment;

export default function PromptToVideoStudioPage() {
  const router = useRouter();
  const [prompt, setPrompt] = useState(
    'Create a thirty-second motivational video about discipline with narration and captions.'
  );
  const [selectedTreatment, setTreatment] = useState<Treatment>('custom');
  const [durationSeconds, setDurationSeconds] = useState(30);
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '9:16' | '1:1' | '4:5'>('16:9');
  const [style, setStyle] = useState('motivational');
  const [language, setLanguage] = useState<'en' | 'hi' | 'hinglish'>('en');
  const [includeVoiceover, setIncludeVoiceover] = useState(true);
  const [includeMusic, setIncludeMusic] = useState(true);
  const [useStockFootage, setUseStockFootage] = useState(false);
  const [job, setJob] = useState<{ _id: string; status: string; progress: number; stage: string; errorMessage?: string; result?: { speechProviders?: string[]; scenes?: number; stockRequested?: boolean; stockCredits?: { scene: number; attribution: string; url: string }[]; storyboard?: { title: string; script: string; providerUsed: string; scenes: { index: number; title: string; narration: string; durationSeconds: number }[] } } } | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [jobAction, setJobAction] = useState(false);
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

  async function changeJob(action: 'cancel' | 'retry') {
    if (!job) return;
    setJobAction(true);
    setError(null);
    try {
      const response = await apiFetch<{ job: NonNullable<typeof job> }>(`/api/jobs/${job._id}/${action}`, { method: 'POST' });
      setJob(response.job);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not update generation job');
    } finally {
      setJobAction(false);
    }
  }

  async function handleGenerate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const guidance = treatment[selectedTreatment].guidance;
      const requestPrompt = guidance ? guidance + '\n\nBrief:\n' + prompt.trim() : prompt.trim();
      if (requestPrompt.length > 4000) throw new Error('Shorten the brief to fit the 4,000-character limit.');
      const res = await apiFetch<{ project: { _id: string }; job: any }>('/api/ai/prompt-to-video', {
        method: 'POST',
        body: JSON.stringify({
          prompt: requestPrompt,
          durationSeconds,
          aspectRatio,
          style,
          language,
          includeVoiceover,
          includeMusic,
          useStockFootage,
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
          <label className="block text-sm font-medium">
            Video type
            <select value={selectedTreatment} className="mt-1 block w-full rounded-lg bg-[var(--bg-canvas)] p-2"
              onChange={(event) => {
                const next = event.target.value as Treatment;
                setTreatment(next);
                setStyle(treatment[next].style);
                setAspectRatio(treatment[next].ratio);
              }}>
              {Object.entries(treatment).map(([key, preset]) => <option key={key} value={key}>{preset.label}</option>)}
            </select>
          </label>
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

          <div className="space-y-1 text-sm">
            <label className="inline-flex items-center gap-2">
              <input type="checkbox" checked={useStockFootage} onChange={(event) => setUseStockFootage(event.target.checked)} />
              Find stock footage from Pexels
            </label>
            {useStockFootage && <p className="text-xs text-[var(--text-muted)]">Scene search terms are sent to <a href="https://www.pexels.com/" className="underline">Pexels</a>. Scenes without a match use graphic cards.</p>}
          </div>
          <button
            type="submit"
            disabled={submitting || job?.status === 'active' || job?.status === 'queued'}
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
            <p role="status" className="text-xs text-[var(--text-secondary)]">{job.stage}</p>
            {job.errorMessage && job.status === 'failed' && <p role="alert" className="text-sm text-[var(--danger)]">{job.errorMessage}</p>}
            {(job.status === 'queued' || job.status === 'active') && <button type="button" disabled={jobAction} className="text-sm underline" onClick={() => void changeJob('cancel')}>Cancel generation</button>}
            {job.status === 'failed' && <button type="button" disabled={jobAction} className="text-sm underline" onClick={() => void changeJob('retry')}>Retry generation</button>}
            {job.status === 'completed' && Boolean(job.result?.speechProviders?.length) && <p className="text-xs">Speech providers used {job.result?.speechProviders?.join(', ')}</p>}

            {job.status === 'completed' && job.result?.storyboard && (
              <details className="space-y-2 text-sm">
                <summary className="cursor-pointer">Script and storyboard</summary>
                <p className="text-xs text-[var(--text-muted)]">{job.result.storyboard.providerUsed === 'heuristic' ? 'Template-based storyboard' : `Planner: ${job.result.storyboard.providerUsed}`}</p>
                <p className="whitespace-pre-wrap">{job.result.storyboard.script}</p>
                <ol className="space-y-2">
                  {job.result.storyboard.scenes.map((scene) => <li key={scene.index}>
                    <strong>{scene.title}</strong> <span className="text-[var(--text-muted)]">· planned {scene.durationSeconds}s</span>
                    <p>{scene.narration}</p>
                  </li>)}
                </ol>
              </details>
            )}
            {job.status === 'completed' && job.result?.stockRequested && (
              <div className="space-y-1 text-xs">
                <p>{job.result.stockCredits?.length ?? 0} of {job.result.scenes ?? 0} scenes used <a href="https://www.pexels.com/" className="underline">Pexels footage</a>.</p>
                {job.result.stockCredits?.map((credit) => (
                  <p key={credit.scene}>Scene {credit.scene} · <a href={credit.url} className="underline">{credit.attribution}</a></p>
                ))}
              </div>
            )}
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
