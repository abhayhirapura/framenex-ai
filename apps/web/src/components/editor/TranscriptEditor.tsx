'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';

type Transcript = { __v: number; provider: string; segments: { id: string; startMs: number; endMs: number; text: string }[] };
function time(ms: number) {
  const seconds = Math.floor(ms / 1000);
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((part) => String(part).padStart(2, '0')).join(':') + ',' + String(ms % 1000).padStart(3, '0');
}

export function TranscriptEditor({ assetId }: { assetId: string }) {
  const [open, setOpen] = useState(false);
  const [transcript, setTranscript] = useState<Transcript | null>(null);
  const [selection, setSelection] = useState('');
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const [refresh, reload] = useState(0);
  const path = '/api/media/' + assetId + '/transcript';
  const current = transcript?.segments.find((segment) => segment.id === selection);
  const genuine = transcript && transcript.provider !== 'speech_activity_fallback';
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setLoading(true);
    apiFetch<{ transcript: Transcript | null }>(path, { signal: controller.signal })
      .then(({ transcript }) => { if (!controller.signal.aborted) { setTranscript(transcript); setSelection(''); setError(''); } })
      .catch((cause: unknown) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Transcript unavailable'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [open, path, refresh]);

  function download() {
    if (!genuine) return;
    const data = transcript.segments.map((cue, index) =>
      (index + 1) + '\n' + time(cue.startMs) + ' --> ' + time(cue.endMs) + '\n' + cue.text.replace(/\r?\n(?:[ \t]*\r?\n)+/g, '\n')).join('\n\n') + '\n';
    const url = URL.createObjectURL(new Blob([data], { type: 'application/x-subrip' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'transcript.srt';
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <details className="text-xs" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer">Source transcript</summary>
    {open && (loading ? <p role="status">Loading transcript…</p> : !genuine ? <p className="my-1">{transcript ? 'Speech activity only. Run analysis with Whisper to transcribe.' : 'No saved transcript.'}</p> :
      <form className="space-y-2 pt-2" onSubmit={async (event) => {
        event.preventDefault();
        if (!current || saving) return;
        setSaving(true);
        setError('');
        try {
          const result = await apiFetch<{ transcript: Transcript }>(path, { method: 'PATCH',
            body: JSON.stringify({ segmentId: current.id, revision: transcript.__v, text }) });
          setTranscript(result.transcript);
        } catch (cause) { setError(cause instanceof Error ? cause.message : 'Transcript edit failed'); }
        finally { setSaving(false); }
      }}>
        <label className="block">Subtitle cue
          <select className="block w-full rounded bg-[var(--bg-canvas)]" value={selection} onChange={(event) => {
            setSelection(event.target.value);
            setText(transcript.segments.find((cue) => cue.id === event.target.value)?.text ?? '');
          }}>
            <option value="">Choose a cue</option>
            {transcript.segments.map((cue) => <option key={cue.id} value={cue.id}>{time(cue.startMs)} · {cue.text.slice(0, 60)}</option>)}
          </select>
        </label>
        {current && <label className="block">Cue text<textarea className="block w-full rounded bg-[var(--bg-canvas)]" rows={3}
          maxLength={500} value={text} onChange={(event) => setText(event.target.value)} /></label>}
        <div className="flex flex-wrap gap-2">
          {current && <button className="underline" disabled={saving || !text.trim() || text.trim() === current.text}>Save edit</button>}
          <button type="button" className="underline" onClick={download} disabled={!transcript.segments.length}>Download SRT</button>
        </div>
      </form>)}
    {open && <button type="button" className="underline" onClick={() => reload(refresh + 1)}>Reload transcript</button>}
    {error && <p role="alert">{error}</p>}
  </details>;
}
