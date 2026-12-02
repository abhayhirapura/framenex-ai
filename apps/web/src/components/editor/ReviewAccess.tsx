'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';

interface Reviewer { _id: string; name: string; email: string }

export function ReviewAccess({ projectId, purpose = 'review' }: { projectId: string; purpose?: 'review' | 'editor' }) {
  const [open, setOpen] = useState(false);
  const [reviewers, setReviewers] = useState<Reviewer[]>([]);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const editing = purpose === 'editor';
  const url = `/api/projects/${projectId}/${editing ? 'collaborative-editor' : 'review'}/access`;
  const reviewPath = `/${editing ? 'collaborate' : 'review'}/${projectId}`;
  const accessKey = editing ? 'editors' : 'reviewers';

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    apiFetch<Record<string, Reviewer[]>>(url, { signal: controller.signal })
      .then((result) => setReviewers(result[accessKey]))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : 'Access list unavailable');
      });
    return () => controller.abort();
  }, [open, url, accessKey]);

  async function change(reviewerId?: string) {
    setBusy(true);
    setMessage('');
    try {
      if (reviewerId) {
        await apiFetch(url + '/' + reviewerId, { method: 'DELETE' });
      } else {
        await apiFetch(url, { method: 'POST', body: JSON.stringify({ email }) });
        setEmail('');
      }
      setReviewers((await apiFetch<Record<string, Reviewer[]>>(url))[accessKey]);
      setMessage(reviewerId ? 'Access removed.' : editing ? 'Editor access granted.' : 'Review access granted.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not update access');
    } finally {
      setBusy(false);
    }
  }

  return <details className="space-y-2 rounded-lg border border-[var(--border-subtle)] p-2 text-xs" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer font-semibold">{editing ? 'Share timeline editing' : 'Share project review'}</summary>
    <form onSubmit={(event) => { event.preventDefault(); void change(); }} className="space-y-1">
      <label className="block">{editing ? 'Editor account email' : 'Reviewer account email'}
        <input required type="email" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)}
          className="mt-1 block w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-1" />
      </label>
      <button type="submit" disabled={busy} className="underline disabled:opacity-50">Grant access</button>
    </form>
    <div className="flex flex-wrap gap-2">
      <Link href={reviewPath} className="underline">{editing ? 'Open shared editor' : 'Open review page'}</Link>
      <button type="button" className="underline" onClick={async () => {
        try {
          await navigator.clipboard.writeText(new URL(reviewPath, window.location.origin).href);
          setMessage('Link copied.');
        } catch {
          setMessage('Unable to copy the link. Open the page to copy its address.');
        }
      }}>Copy link</button>
    </div>
    {reviewers.map((reviewer) => <div key={reviewer._id} className="flex items-center justify-between gap-2">
      <span className="truncate" title={reviewer.email}>{reviewer.name || reviewer.email}</span>
      <button type="button" className="underline" disabled={busy} onClick={() => void change(reviewer._id)} aria-label={`Remove ${reviewer.email}`}>Remove</button>
    </div>)}
    {message && <p role="status">{message}</p>}
  </details>;
}
