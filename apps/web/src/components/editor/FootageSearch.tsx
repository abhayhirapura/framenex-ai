'use client';

import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '@/lib/api';

type SearchAsset = { _id: string; originalFilename: string; kind: 'video' | 'audio'; durationMs: number };
type SearchHit = { id: string; text: string; startMs: number; endMs: number; asset?: SearchAsset };
type AnalysisJob = { _id: string; status: string };

export function FootageSearch({ projectId, onAdd }: {
  projectId: string;
  onAdd: (asset: SearchAsset, source: { startMs: number; endMs: number; durationMs: number }, asBroll?: boolean) => void;
}) {
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<'transcript' | 'visual'>('transcript');
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchMethod, setSearchMethod] = useState<string>();
  const [indexing, setIndexing] = useState(false);
  const [error, setError] = useState('');
  const [analysis, setAnalysis] = useState<AnalysisJob[]>([]);
  const analysisPending = analysis.some(({ status }) => status === 'queued' || status === 'active');
  const searchRequest = useRef<AbortController | null>(null);

  useEffect(() => () => searchRequest.current?.abort(), []);
  useEffect(() => {
    if (!analysisPending) return;
    let disposed = false;
    const timer = window.setTimeout(async () => {
      try {
        const updated = await Promise.all(analysis.map(async (job) => {
          if (job.status !== 'queued' && job.status !== 'active') return job;
          return (await apiFetch<{ job: AnalysisJob }>(`/api/jobs/${job._id}`)).job;
        }));
        if (!disposed) setAnalysis(updated);
      } catch (cause) {
        if (!disposed) {
          setError(cause instanceof Error ? cause.message : 'Unable to read analysis progress');
          setAnalysis([]);
        }
      }
    }, 2500);
    return () => { disposed = true; window.clearTimeout(timer); };
  }, [analysis, analysisPending]);

  async function search() {
    if (!query.trim()) return;
    searchRequest.current?.abort();
    const controller = new AbortController();
    searchRequest.current = controller;
    setSearching(true);
    setError('');
    setHits(null);
    try {
      const result = await apiFetch<{ method: string; results: SearchHit[] }>(
        `/api/ai/projects/${projectId}/footage-search?q=${encodeURIComponent(query.trim())}&mode=${mode}`,
        { signal: controller.signal },
      );
      if (!controller.signal.aborted) {
        setHits(result.results);
        setSearchMethod(result.method);
      }
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Search failed');
    } finally {
      if (!controller.signal.aborted) setSearching(false);
    }
  }

  async function analyze() {
    setIndexing(true);
    setError('');
    try {
      const result = await apiFetch<{ jobs: AnalysisJob[] }>(`/api/ai/projects/${projectId}/analyze`, { method: 'POST' });
      setAnalysis(result.jobs);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to queue analysis');
    } finally {
      setIndexing(false);
    }
  }

  return (
    <details className="space-y-2 rounded-lg border border-[var(--border-subtle)] p-2 text-xs">
      <summary className="cursor-pointer font-semibold">Find in footage</summary>
      <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void search(); }}>
        <select aria-label="Footage search mode" value={mode} onChange={(event) => {
          searchRequest.current?.abort();
          setSearching(false);
          setHits(null);
          setMode(event.target.value === 'visual' ? 'visual' : 'transcript');
        }} className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1">
          <option value="transcript">Transcript</option>
          <option value="visual">Visual labels</option>
        </select>
        <input aria-label="Search footage" maxLength={300} value={query}
          onChange={(event) => setQuery(event.target.value)} placeholder="Describe what to find"
          className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1.5" />
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={searching || !query.trim()} className="rounded bg-[var(--accent)] px-2 py-1 text-white disabled:opacity-50">
            {searching ? 'Searching…' : 'Search'}
          </button>
          <button type="button" disabled={indexing || analysisPending} onClick={() => void analyze()}
            className="rounded border border-[var(--border-subtle)] px-2 py-1 disabled:opacity-50">Analyze timeline media</button>
        </div>
      </form>
      {analysis.length > 0 && <p role="status">
        {analysis.filter(({ status }) => status === 'completed').length}/{analysis.length} media analyses completed
        {analysis.some(({ status }) => status === 'failed') ? ' · Some analyses failed' : ''}
      </p>}
      {error && <p role="alert" className="text-[var(--danger)]">{error}</p>}
      {hits && hits.length > 0 && <p className="text-[var(--text-muted)]">{searchMethod === 'visual_embeddings' ? 'Meaning-based frame label matches' : searchMethod === 'local_embeddings' ? 'Meaning-based matches' : searchMethod === 'visual_label_match' ? 'Model-generated frame labels' : 'Transcript word matches'}</p>}
      {hits?.length === 0 && <p>{mode === 'visual' ? 'No matching indexed frame labels.' : 'No matches in saved transcripts.'}</p>}
      {hits?.map((hit) => {
        const asset = hit.asset;
        return <div key={`${asset?._id}-${hit.id}-${hit.startMs}`} className="space-y-1 border-t border-[var(--border-subtle)] pt-2">
          <p className="line-clamp-3">{hit.text}</p>
          <p className="text-[var(--text-muted)]">{asset?.originalFilename} · {(hit.startMs / 1000).toFixed(1)}–{(hit.endMs / 1000).toFixed(1)} s</p>
          {asset && asset.durationMs > hit.startMs && (
            <div className="flex flex-wrap gap-2">
              <button type="button" className="text-[var(--cyan)] underline"
                onClick={() => onAdd(asset, { startMs: hit.startMs, endMs: hit.endMs, durationMs: asset.durationMs })}>Add excerpt</button>
              {asset.kind === 'video' && <button type="button" className="text-[var(--cyan)] underline"
                onClick={() => onAdd(asset, { startMs: hit.startMs, endMs: hit.endMs, durationMs: asset.durationMs }, true)}>B-roll at playhead</button>}
            </div>
          )}
        </div>;
      })}
    </details>
  );
}
