'use client';

import { useParams } from 'next/navigation';
import { useState } from 'react';
import { ReviewNotes } from '@/components/editor/ReviewNotes';
import { BrandLogo } from '@/components/Logo';

export default function SharedReviewPage() {
  const { id } = useParams<{ id: string }>();
  const [tick, setTick] = useState(0);
  return <main className="mx-auto min-h-screen max-w-2xl space-y-5 p-6">
    <BrandLogo href="/dashboard" />
    <h1 className="text-2xl font-semibold">Shared project review</h1>
    <ReviewNotes key={id} projectId={id} tick={tick} seek={setTick} standalone />
  </main>;
}
