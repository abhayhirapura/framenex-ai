'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { io } from 'socket.io-client';
import { msToTicks, ticksToSeconds, type TimelineDocument, type TimelineOperation } from '@framenex/shared';
import { canRebaseClipEdits, getTimelineDurationTicks } from '@framenex/timeline-engine';
import { PreviewMonitor } from '@/components/editor/PreviewMonitor';
import { API_BASE, ApiError, apiFetch, getStoredToken } from '@/lib/api';

type SharedProject = { _id: string; __v: number; title: string; timeline: TimelineDocument };
type Draft = { baseline: SharedProject; id: string; x: number; y: number; brightness: number; volume: number; start: number; duration: number };

export default function CollaborativeEditor() {
  const { id } = useParams<{ id: string }>();
  return <SharedEditor key={id} id={id} />;
}

function SharedEditor({ id }: { id: string }) {
  const [project, setProject] = useState<SharedProject | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [tick, setTick] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [notice, setNotice] = useState('');
  const url = `/api/projects/${id}`;
  const submitting = useRef(false);
  const readLatest = useCallback((signal?: AbortSignal) =>
    apiFetch<{ project: SharedProject }>(url + '/collaborative-editor', { signal }), [url]);

  function accept(next: SharedProject) {
    setProject((current) => !current || next.__v >= current.__v ? next : current);
  }

  useEffect(() => {
    const controller = new AbortController();
    const token = getStoredToken();
    let generation = 0;
    async function refresh() {
      const request = ++generation;
      try {
        const { project: next } = await readLatest(controller.signal);
        if (request !== generation || controller.signal.aborted) return;
        accept(next);
        setNotice('');
      } catch (error) {
        if (controller.signal.aborted || request !== generation) return;
        if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
          setProject(null);
          setDraft(null);
        }
        setNotice(error instanceof Error ? error.message : 'Shared editor unavailable');
      }
    }
    const socket = token ? io(API_BASE, { auth: { token } }) : null;
    socket?.on('connect', refresh);
    socket?.on('timeline:changed', (event: { projectId?: string }) => {
      if (event.projectId === id) void refresh();
    });
    const timer = window.setInterval(() => void refresh(), 30_000);
    void refresh();
    return () => { window.clearInterval(timer); controller.abort(); socket?.disconnect(); };
  }, [id, readLatest]);

  const duration = project ? getTimelineDurationTicks(project.timeline) : 0;
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      const advance = msToTicks(now - last);
      last = now;
      setTick((current) => Math.min(duration, current + advance));
    }, 33);
    return () => window.clearInterval(timer);
  }, [duration, playing]);

  function openDraft(clipId: string) {
    if (!project) return;
    const clip = project.timeline.clips.find((candidate) => candidate.id === clipId);
    if (!clip) { setDraft(null); return; }
    setPlaying(false);
    setTick(clip.timelineStartTicks);
    setMessage('');
    setDraft({ baseline: project, id: clipId, x: clip.transform.x, y: clip.transform.y,
      brightness: clip.colorGrade.brightness, volume: clip.audio.volume,
      start: ticksToSeconds(clip.timelineStartTicks), duration: ticksToSeconds(clip.durationTicks) });
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || submitting.current) return;
    const clip = draft.baseline.timeline.clips.find((candidate) => candidate.id === draft.id);
    if (!clip) return;
    const operations: TimelineOperation[] = [];
    const start = msToTicks(draft.start * 1000);
    const duration = msToTicks(draft.duration * 1000);
    if (clip.timelineStartTicks !== start || clip.durationTicks !== duration) {
      operations.push({ type: 'TRIM_CLIP', clipId: clip.id, durationTicks: duration, timelineStartTicks: start });
    }
    if (clip.transform.x !== draft.x || clip.transform.y !== draft.y) {
      operations.push({ type: 'UPDATE_CLIP_TRANSFORM', clipId: clip.id, transform: { x: draft.x, y: draft.y } });
    }
    if (clip.audio.volume !== draft.volume) operations.push({ type: 'UPDATE_CLIP_AUDIO', clipId: clip.id, audio: { volume: draft.volume } });
    if (clip.colorGrade.brightness !== draft.brightness) {
      operations.push({ type: 'UPDATE_CLIP_COLOR', clipId: clip.id, colorGrade: { brightness: draft.brightness } });
    }
    if (!operations.length) { setMessage('No changes to save'); return; }
    submitting.current = true;
    setSaving(true);
    setMessage('');
    const submit = (expectedRevision: number) => apiFetch<{ project: SharedProject }>(url + '/timeline/ops', {
      method: 'POST', body: JSON.stringify({ expectedRevision, operations, saveVersion: true, label: 'Shared clip edit' }),
    });
    try {
      let result;
      try {
        result = await submit(draft.baseline.__v);
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 409) throw error;
        const { project: latest } = await readLatest();
        accept(latest);
        if (!canRebaseClipEdits(draft.baseline.timeline, latest.timeline, operations)) {
          setMessage('This clip or track changed after you selected it. Select the clip again to start from the latest version.');
          return;
        }
        result = await submit(latest.__v);
      }
      accept(result.project);
      setDraft((current) => current ? { ...current, baseline: result.project } : null);
      setMessage('Changes saved');
    } catch (error) {
      if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
        const allowed = await readLatest().then(() => true, () => false);
        if (!allowed) { setProject(null); setDraft(null); }
      }
      setMessage(error instanceof Error ? error.message : 'Could not save the edit');
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  return <main className="mx-auto max-w-6xl space-y-5 p-4 md:p-8">
    <header className="flex flex-wrap items-center justify-between gap-4">
      <h1 className="text-2xl font-semibold">{project?.title ?? 'Shared timeline editor'}</h1>
      <Link href="/dashboard" className="underline">Dashboard</Link>
    </header>
    {(notice || message) && <p role="status" className="rounded-lg border border-[var(--border-subtle)] px-4 py-2">{notice || message}</p>}
    {!project ? <>
      <p>Sign in with the account the owner granted editor access to.</p>
      <Link href="/auth?mode=login" className="underline">Sign in</Link>
    </> : <div className="grid gap-5 lg:grid-cols-[2fr_1fr]">
      <section className="min-w-0 space-y-3">
        <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)]">
          <PreviewMonitor timeline={project.timeline} playheadTicks={Math.min(tick, duration)} isPlaying={playing && tick < duration} playbackRate={1} />
        </div>
        <div className="flex items-center gap-3">
          <button type="button" className="rounded border border-[var(--border-subtle)] px-3 py-1" onClick={() => {
            if (tick >= duration) setTick(0);
            setPlaying(tick >= duration || !playing);
          }}>{playing && tick < duration ? 'Pause' : 'Play'}</button>
          <input aria-label="Seek shared timeline" type="range" min={0} max={Math.max(1, duration)} step={100}
            value={Math.min(tick, duration)} onChange={(event) => setTick(event.currentTarget.valueAsNumber)}
            className="min-w-0 flex-1" />
          <span className="tabular-nums">{ticksToSeconds(Math.min(tick, duration)).toFixed(2)} s</span>
        </div>
      </section>
      <section className="min-w-0 space-y-3 rounded-xl border border-[var(--border-subtle)] p-4">
        <label className="block">Clip
          <select className="mt-1 block w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1"
            disabled={saving} value={draft?.id ?? ''} onChange={(event) => openDraft(event.currentTarget.value)}>
            <option value="">Select a clip</option>
            {project.timeline.clips.map((clip) => <option key={clip.id} value={clip.id}>
              {clip.label} · {ticksToSeconds(clip.timelineStartTicks).toFixed(2)} s
            </option>)}
          </select>
        </label>
        {draft && <form onSubmit={save} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            {([
              ['start', 'Timeline start (s)', 0, 86400],
              ['duration', 'Duration (s)', 1 / 30000, 86400],
              ['x', 'Horizontal position', -4000, 4000],
              ['y', 'Vertical position', -4000, 4000],
              ['brightness', 'Brightness', -0.5, 0.5],
              ['volume', 'Volume', 0, 2],
            ] as const).map(([field, label, min, max]) => <label key={field} className="block text-sm">
              {label}
              <input type="number" required min={min} max={max} step="any" disabled={saving}
                className="mt-1 w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1"
                value={Number.isFinite(draft[field]) ? draft[field] : ''}
                onChange={(event) => {
                  const value = event.currentTarget.valueAsNumber;
                  setDraft((current) => current && { ...current, [field]: value });
                }} />
            </label>)}
          </div>
          <div className="flex flex-wrap gap-3">
            <button type="submit" disabled={saving} className="rounded border border-[var(--border-subtle)] px-3 py-1 font-medium">Save clip changes</button>
            <button type="button" disabled={saving} onClick={() => openDraft(draft.id)} className="underline">Reset draft</button>
          </div>
        </form>}
      </section>
    </div>}
  </main>;
}
