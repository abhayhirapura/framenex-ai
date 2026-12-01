'use client';

import { useQueries, useQuery } from '@tanstack/react-query';
import { requestMediaUrl } from './api';

function mediaQuery(path: string) {
  return {
    queryKey: ['signed-media', path],
    queryFn: () => requestMediaUrl(path),
    staleTime: 9 * 60 * 1000,
    refetchInterval: 9 * 60 * 1000,
    refetchIntervalInBackground: true,
    gcTime: 0,
  };
}

export function useMediaUrl(path: string) {
  return useQuery(mediaQuery(path)).data;
}

export function useMediaUrls(paths: string[]) {
  const queries = useQueries({ queries: paths.map(mediaQuery) });
  return Object.fromEntries(paths.map((path, index) => [path, queries[index].data]));
}
