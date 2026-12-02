'use client';

import { useEffect, useState } from 'react';
import { ReviewPlayback, type PlaybackState } from './ReviewPlayback';
import { ticksToSeconds, msToTicks } from '@framenex/shared';
import { io } from 'socket.io-client';
import { API_BASE, apiFetch, getStoredToken } from '@/lib/api';

type Note = { _id: string; tick: number; text: string; resolved: boolean };

export function ReviewNotes({ projectId, tick, seek, standalone = false }: { projectId: string; tick: number; seek: (tick: number) => void; standalone?: boolean }) {
  const [notes, setNotes] = useState<Note[]>([]);
  const [text, setText] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [title, setTitle] = useState('');
  const [duration, setDuration] = useState(0);
  const [canResolve, setCanResolve] = useState(false);
  const [authorized, setAuthorized] = useState(false);
  const [playback, setPlayback] = useState<{ state: PlaybackState | null; serverNowMs: number; receivedAt: number } | null>(null);
  const url = `/api/projects/${projectId}/review`;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let sequence = 0;
    async function refresh() {
      const request = ++sequence;
      try {
        const snapshot = await apiFetch<{ comments: Note[]; title: string; durationTicks: number; canResolve: boolean; playback: PlaybackState | null; serverNowMs: number }>(url, { signal });
        if (signal.aborted || request !== sequence) return;
        setNotes(snapshot.comments);
        setTitle(snapshot.title);
        setDuration(snapshot.durationTicks);
        setCanResolve(snapshot.canResolve);
        setAuthorized(true);
        setPlayback({ state: snapshot.playback, serverNowMs: snapshot.serverNowMs, receivedAt: performance.now() });
        setError('');
      } catch (cause) {
        if (signal.aborted || request !== sequence) return;
        setAuthorized(false);
        setNotes([]);
        setTitle('');
        setPlayback(null);
        setError(cause instanceof Error ? cause.message : 'Could not load review notes');
      }
    }
    const token = getStoredToken();
    const socket = token ? io(API_BASE, { auth: { token } }) : null;
    socket?.on('connect', refresh);
    socket?.on('review:changed', (event: { projectId: string }) => { if (event.projectId === projectId) void refresh(); });
    const timer = window.setInterval(() => void refresh(), 30_000);
    void refresh();
    return () => { controller.abort(); socket?.disconnect(); window.clearInterval(timer); };
  }, [projectId, url]);

  return <details open={standalone || undefined} className="space-y-2 rounded-lg border border-[var(--border-subtle)] p-2 text-xs">
    <summary className="cursor-pointer font-semibold">{standalone && title ? title : 'Project review notes'}</summary>
    {standalone && authorized && playback && <ReviewPlayback projectId={projectId} {...playback} owner={canResolve}
      onTime={(seconds) => seek(msToTicks(seconds * 1000))}
      onPlayback={(state, serverNowMs) => setPlayback({ state, serverNowMs, receivedAt: performance.now() })} />}
    {standalone && authorized && <label className="block">Review timestamp
      <input className="block w-full" type="range" min={0} max={duration} step={1} value={Math.min(tick, duration)}
        onChange={(event) => seek(event.target.valueAsNumber)} />
    </label>}
    {authorized && <form className="space-y-1" onSubmit={async (event) => {
      event.preventDefault();
      if (!text.trim() || pending) return;
      setPending(true);
      setError('');
      try {
        const { comment } = await apiFetch<{ comment: Note }>(url, { method: 'POST', body: JSON.stringify({ tick, text }) });
        setNotes((previous) => [comment, ...previous.filter((item) => item._id !== comment._id)].slice(0, 100));
        setText('');
      } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save review note'); }
      finally { setPending(false); }
    }}>
      <textarea aria-label="Note at playhead" placeholder="Note at the playhead" rows={2} maxLength={1000}
        value={text} onChange={(event) => setText(event.target.value)}
        className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-1" />
      <button type="submit" className="underline disabled:opacity-50" disabled={pending || !text.trim()}>Add at {ticksToSeconds(tick).toFixed(2)} s</button>
    </form>}
    {error && <p role="alert">{error}</p>}
    {notes.map((note) => <article key={note._id} className="space-y-1 border-t border-[var(--border-subtle)] pt-1">
      <button type="button" className="text-[var(--cyan)] underline" onClick={() => seek(note.tick)}>{ticksToSeconds(note.tick).toFixed(2)} s</button>
      <p className="whitespace-pre-wrap break-words">{note.text}</p>
      {canResolve && <button type="button" className="underline" disabled={pending} onClick={async () => {
        setPending(true);
        setError('');
        try {
          const { comment } = await apiFetch<{ comment: Note }>(url + '/' + note._id,
            { method: 'PATCH', body: JSON.stringify({ resolved: !note.resolved }) });
          setNotes((previous) => previous.map((item) => item._id === comment._id ? comment : item));
        } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not update review note'); }
        finally { setPending(false); }
      }}>{note.resolved ? 'Reopen resolved note' : 'Resolve note'}</button>}
    </article>)}
  </details>;
}
