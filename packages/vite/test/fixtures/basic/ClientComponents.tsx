'use client';

import { useState } from 'react';
import { clientMarker } from './client-side-effect.js';

interface ClientCounterProps {
  readonly initialCount: number;
  readonly label: string;
  readonly children?: React.ReactNode;
}

export default function ClientCounter({ initialCount, label, children }: ClientCounterProps) {
  const [count, setCount] = useState(initialCount);

  return (
    <section data-client-marker={clientMarker}>
      <button type="button" onClick={() => setCount((current) => current + 1)}>
        {label}: {count}
      </button>
      {children}
    </section>
  );
}

export function ClientBadge({ label }: { readonly label: string }) {
  return <aside>{label}</aside>;
}
