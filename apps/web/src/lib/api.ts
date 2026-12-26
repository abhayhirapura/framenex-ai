'use client';

// Production deployments normally put Next.js and the API behind the same
// reverse proxy. Keeping the fallback relative prevents a deployed browser
// from accidentally calling its own localhost when the build arg is omitted.
export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL || (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:4000');

export function getStoredToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('framenex_token');
}

export function setStoredToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  if (token) localStorage.setItem('framenex_token', token);
  else localStorage.removeItem('framenex_token');
}

export class ApiError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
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
    throw new ApiError(res.status, msg);
  }
  return data as T;
}

export async function requestMediaUrl(path: string): Promise<string> {
  return (await requestMediaGrant(path)).url;
}

export async function requestMediaGrant(path: string, signal?: AbortSignal): Promise<{ url: string; refreshAfterMs: number }> {
  const { grant, expiresIn } = await apiFetch<{ grant: string; expiresIn: number }>('/api/media-grants', {
    method: 'POST',
    body: JSON.stringify({ path }),
    signal,
  });
  const lifetimeMs = Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn * 1000 : 60_000;
  const refreshAfterMs = Math.max(250, lifetimeMs - Math.min(60_000, lifetimeMs * 0.25));
  return { url: `${API_BASE}${path}?grant=${encodeURIComponent(grant)}`, refreshAfterMs };
}
