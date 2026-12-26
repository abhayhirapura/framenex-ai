'use client';

import Link from 'next/link';
import { Clapperboard } from 'lucide-react';

export function BrandLogo({ href = '/' }: { href?: string }) {
  return (
    <Link href={href} className="inline-flex items-center gap-2.5 group focus:outline-none">
      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent)] text-white shadow-sm transition-transform group-hover:scale-105">
        <Clapperboard className="h-4 w-4" />
      </span>
      <span className="whitespace-nowrap text-base font-semibold tracking-tight text-[var(--text-primary)]">
        FrameNex <span className="text-[var(--accent-hover)]">AI</span>
      </span>
    </Link>
  );
}
