'use client';

import { useCallback } from 'react';
import { queryOptions, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { requestMediaGrant } from './api';

function mediaQuery(path: string) {
  return queryOptions({
    queryKey: ['signed-media', path],
    enabled: Boolean(path),
    queryFn: ({ signal }) => requestMediaGrant(path, signal),
    staleTime: (query) => query.state.data?.refreshAfterMs ?? 0,
    refetchInterval: (query) => query.state.data?.refreshAfterMs ?? false,
    refetchIntervalInBackground: true,
    gcTime: 0,
  });
}

export function useMediaUrl(path: string) {
  return useQuery(mediaQuery(path)).data?.url;
}

export function useMediaUrls(paths: string[]) {
  const queries = useQueries({ queries: paths.map(mediaQuery) });
  return Object.fromEntries(paths.map((path, index) => [path, queries[index].data?.url]));
}

/** Recover stalled range requests after a background tab misses its renewal timer. */
export function useRecoverMediaGrant() {
  const client = useQueryClient();
  return useCallback((path: string) => {
    const options = mediaQuery(path);
    const state = client.getQueryState(options.queryKey);
    const data = client.getQueryData(options.queryKey);
    const now = Date.now();
    if (!state || !data || state.fetchStatus !== 'idle' ||
        now - state.dataUpdatedAt < data.refreshAfterMs || now - state.errorUpdatedAt < 15_000) return;
    void client.refetchQueries({ queryKey: options.queryKey, exact: true, type: 'active' }, { cancelRefetch: false });
  }, [client]);
}
