'use client';

import { useState } from 'react';
import { useSubmit } from './useSubmit.js';
import { clientMarker } from './client-side-effect.js';

interface ClientCounterProps {
  readonly initialCount: number;
  readonly label: string;
  readonly children?: React.ReactNode;
}

export default function ClientCounter({ initialCount, label, children }: ClientCounterProps) {
  const [count, setCount] = useState(initialCount);
  const [draft, setDraft] = useState('');
  const [submitted, setSubmitted] = useState('');

  const handleSubmit = useSubmit(() => {
    setSubmitted(draft.trim());
    setDraft('');
  });

  return (
    <section data-client-marker={clientMarker}>
      <button type="button" onClick={() => setCount((current) => current + 1)}>
        {label}: {count}
      </button>
      <form onSubmit={handleSubmit}>
        <label>
          Client message
          <input aria-label="Client message" value={draft} onChange={(event) => setDraft(event.currentTarget.value)} />
        </label>
        <button type="submit">Send client message</button>
      </form>
      {submitted.length > 0 ? <output>Submitted in browser: {submitted}</output> : null}
      {children}
    </section>
  );
}

export function ClientBadge({ label }: { readonly label: string }) {
  return <aside>{label}</aside>;
}
