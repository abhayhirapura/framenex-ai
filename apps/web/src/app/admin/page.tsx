'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Activity, ArrowLeft, Shield } from 'lucide-react';
import { apiFetch } from '@/lib/api';

export default function AdminPage() {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch('/api/admin/overview')
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : 'Admin access required'));
  }, []);

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] p-6">
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Link href="/dashboard" className="text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1">
              <ArrowLeft className="h-4 w-4" /> Dashboard
            </Link>
            <h1 className="text-xl font-semibold inline-flex items-center gap-2">
              <Shield className="h-5 w-5 text-[var(--warning)]" />
              System & Queue Administration
            </h1>
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger)]/10 p-4 text-sm text-[var(--danger)]">
            {error}
          </div>
        )}

        {data && (
          <>
            <div className="grid gap-4 sm:grid-cols-4">
              {Object.entries(data.counts).map(([k, v]) => (
                <div key={k} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
                  <p className="text-xs text-[var(--text-muted)] uppercase">{k}</p>
                  <p className="mt-1 text-2xl font-semibold">{String(v)}</p>
                </div>
              ))}
            </div>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5">
              <h2 className="text-sm font-semibold flex items-center gap-2">
                <Activity className="h-4 w-4 text-[var(--success)]" />
                Runtime Capabilities & Health
              </h2>
              <div className="mt-3 grid gap-2 sm:grid-cols-3 text-xs">
                {Object.entries(data.health).map(([k, v]) => (
                  <div key={k} className="flex justify-between rounded-lg bg-[var(--bg-elevated)] px-3 py-2">
                    <span>{k}</span>
                    <span className={v ? 'text-[var(--success)] font-semibold' : 'text-[var(--danger)]'}>
                      {v ? 'ONLINE' : 'OFFLINE'}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5">
              <h2 className="text-sm font-semibold">BullMQ Worker Queues</h2>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {data.queues.map((q: any) => (
                  <div key={q.name} className="rounded-lg bg-[var(--bg-elevated)] p-3 text-xs">
                    <p className="font-semibold">{q.name}</p>
                    <p className="mt-1 text-[var(--text-secondary)] font-mono">{JSON.stringify(q.counts)}</p>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
