'use client';

import { ApiError, apiFetch } from './api';

type Session = { uploadId: string; chunkSizeBytes: number; chunkCount: number };
type SessionState = { received: number[]; completed: boolean };

export async function uploadProjectMedia<T>(
  file: File,
  projectId: string,
  signal: AbortSignal,
  onProgress: (stage: string) => void,
): Promise<{ asset: T }> {
  // Web Crypto uses a contiguous buffer. Keep large files on the streaming multipart route.
  if (!globalThis.crypto?.subtle || file.size > 128 * 1024 * 1024) {
    const form = new FormData();
    form.append('file', file);
    form.append('projectId', projectId);
    onProgress('Uploading…');
    return apiFetch('/api/media/upload', { method: 'POST', body: form, signal });
  }

  onProgress('Checking file…');
  const digest = await globalThis.crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  signal.throwIfAborted();
  const sha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const key = `framenex-upload:${projectId}:${sha256}`;
  let session: Session | undefined;
  let state: SessionState | undefined;
  const stored = localStorage.getItem(key);
  if (stored) {
    session = JSON.parse(stored) as Session;
    try {
      state = await apiFetch<SessionState>(`/api/media/upload/${session.uploadId}`, { signal });
    } catch (error) {
      if (!(error instanceof ApiError) || ![404, 410].includes(error.status)) throw error;
      session = undefined;
      localStorage.removeItem(key);
    }
  }

  if (!session) {
    session = await apiFetch<Session>('/api/media/upload/init', {
      method: 'POST',
      body: JSON.stringify({ filename: file.name, projectId, sizeBytes: file.size, sha256 }),
      signal,
    });
    localStorage.setItem(key, JSON.stringify(session));
  }

  const endpoint = `/api/media/upload/${session.uploadId}`;
  if (!state?.completed) {
    const received = new Set(state?.received);
    for (let index = 0; index < session.chunkCount; index++) {
      if (received.has(index)) continue;
      onProgress(`Uploading ${received.size}/${session.chunkCount} chunks`);
      const start = index * session.chunkSizeBytes;
      const form = new FormData();
      form.append('chunk', file.slice(start, start + session.chunkSizeBytes), 'chunk.bin');
      await apiFetch(`${endpoint}/chunk?index=${index}`, { method: 'PUT', body: form, signal });
      received.add(index);
    }
  }

  onProgress('Verifying upload…');
  try {
    const result = await apiFetch<{ asset: T }>(`${endpoint}/complete`, { method: 'POST', signal });
    localStorage.removeItem(key);
    return result;
  } catch (error) {
    if (error instanceof ApiError && error.status === 422) {
      await apiFetch(endpoint, { method: 'DELETE', signal }).catch(() => undefined);
      localStorage.removeItem(key);
    }
    throw error;
  }
}
