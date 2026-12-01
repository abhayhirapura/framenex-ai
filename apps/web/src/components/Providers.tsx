'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React, { useEffect, useState } from 'react';

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 10_000,
            retry: 1,
          },
        },
      })
  );

  useEffect(() => {
    const saved = localStorage.getItem('framenex_theme') || 'dark';
    document.documentElement.setAttribute('data-theme', saved);
  }, []);

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

export function toggleTheme(): 'dark' | 'light' {
  const current = document.documentElement.getAttribute('data-theme') || 'dark';
  const next = current === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('framenex_theme', next);
  return next;
}
