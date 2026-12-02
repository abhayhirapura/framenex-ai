'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';

type Job = { _id: string; status: string; progress: number; stage: string; errorMessage?: string };
type Line = { start: string; end: string; text: string };
const blank = () => ({ start: '', end: '', text: '' });

export function DubbingStudio({ projectId, revision, onComplete }: {
  projectId: string; revision: number; onComplete: () => Promise<void>;
}) {
  const [language, setLanguage] = useState<'en' | 'hi' | 'hinglish'>('en');
  const [lines, setLines] = useState<Line[]>([blank()]);
  const [allowHostedSpeech, setAllowHostedSpeech] = useState(false);
  const [job, setJob] = useState<Job | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = job?.status === 'queued' || job?.status === 'active';

  useEffect(() => {
    if (!job || !pending) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const result = await apiFetch<{ job: Job }>(`/api/jobs/${job._id}`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (result.job.status === 'completed') await onComplete();
        if (!controller.signal.aborted) { setError(''); setJob(result.job); }
      } catch (cause) {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : 'Unable to load dubbing progress');
          setJob({ ...job });
        }
      }
    }, 1800);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [job, pending, onComplete]);

  const field = 'block w-full rounded bg-[var(--bg-canvas)] p-1';
  function update(index: number, change: Partial<Line>) {
    setLines((current) => current.map((line, position) => position === index ? { ...line, ...change } : line));
  }

  return (
    <details className="space-y-2 rounded-lg border border-[var(--border-subtle)] p-2 text-xs">
      <summary className="cursor-pointer font-semibold">Dubbing Studio</summary>
      <p className="text-[var(--text-muted)]">Enter the target-language script. Timing uses absolute project seconds. The dub starts muted on a separate track.</p>
      <form className="space-y-2" onSubmit={async (event) => {
        event.preventDefault();
        if (busy || pending) return;
        setBusy(true);
        setError('');
        try {
          const response = await apiFetch<{ job: Job }>(`/api/ai/projects/${projectId}/dub`, {
            method: 'POST',
            body: JSON.stringify({ expectedRevision: revision, language, allowHostedSpeech,
              lines: lines.map((line) => ({ startMs: Math.round(Number(line.start) * 1000), endMs: Math.round(Number(line.end) * 1000), text: line.text })),
            }),
          });
          setJob(response.job);
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : 'Unable to start dubbing');
        } finally { setBusy(false); }
      }}>
        <label>Voice language
          <select className={field} value={language} onChange={(event) => setLanguage(event.target.value as typeof language)}>
            <option value="en">English</option><option value="hi">Hindi</option><option value="hinglish">Hinglish</option>
          </select>
        </label>
        {lines.map((line, index) => <div key={index} className="space-y-1 rounded border border-[var(--border-subtle)] p-1">
          <div className="grid grid-cols-2 gap-1">
            <label>Start (s)<input required className={field} type="number" min={0} step="any" value={line.start} onChange={(event) => update(index, { start: event.target.value })} /></label>
            <label>End (s)<input required className={field} type="number" min={0.25} step="any" value={line.end} onChange={(event) => update(index, { end: event.target.value })} /></label>
          </div>
          <label>Spoken line<textarea required maxLength={400} className={field} rows={2} value={line.text} onChange={(event) => update(index, { text: event.target.value })} /></label>
          {lines.length > 1 && <button type="button" className="underline" onClick={() => setLines((current) => current.filter((_, position) => position !== index))}>Remove line</button>}
        </div>)}
        <button type="button" className="underline" disabled={lines.length >= 12} onClick={() => setLines((current) => [...current, blank()])}>Add line</button>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={allowHostedSpeech} onChange={(event) => setAllowHostedSpeech(event.target.checked)} />
          Allow the configured hosted speech provider to receive this script
        </label>
        <button type="submit" disabled={busy || pending} className="underline disabled:opacity-50">Create alternate audio track</button>
      </form>
      {job && <p role="status">{job.errorMessage || job.stage} · {job.progress}%</p>}
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
