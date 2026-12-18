'use client';

import { useState, type FormEvent } from 'react';

interface ClientComposerProps {
  readonly server: {
    readonly submit: (draft: string) => Promise<{ readonly id: string }>;
  };
}

export default function ClientComposer({ server }: ClientComposerProps) {
  const [draft, setDraft] = useState('');
  const [result, setResult] = useState('');

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const response = await server.submit(draft);
    setResult(response.id);
  };

  return (
    <section>
      <form onSubmit={handleSubmit}>
        <label>
          Message
          <input
            aria-label="Message to save"
            value={draft}
            onChange={(event) => setDraft(event.currentTarget.value)}
          />
        </label>
        <button type="submit">Save message</button>
      </form>
      <output data-testid="server-call-result">{result}</output>
    </section>
  );
}
