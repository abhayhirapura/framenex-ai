'use client';

export const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

export function getStoredToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('framenex_token');
}

export function setStoredToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  if (token) localStorage.setItem('framenex_token', token);
  else localStorage.removeItem('framenex_token');
}

export async function apiFetch<T = unknown>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(options.headers);
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();
  if (!res.ok) {
    const msg = typeof data === 'object' && data && 'error' in data ? String((data as { error: unknown }).error) : `Request failed (${res.status})`;
    throw new Error(msg);
  }
  return data as T;
}

export function mediaStreamUrl(mediaId: string, quality: 'original' | 'proxy' = 'original'): string {
  const token = getStoredToken();
  return `${API_BASE}/api/media/${mediaId}/stream?quality=${quality}&token=${encodeURIComponent(token || '')}`;
}

export function mediaThumbnailUrl(mediaId: string): string {
  const token = getStoredToken();
  return `${API_BASE}/api/media/${mediaId}/thumbnail?token=${encodeURIComponent(token || '')}`;
}

export function exportDownloadUrl(exportId: string): string {
  const token = getStoredToken();
  return `${API_BASE}/api/exports/${exportId}/download?token=${encodeURIComponent(token || '')}`;
}
