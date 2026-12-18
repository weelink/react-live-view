'use client';

import { useState, type FormEvent } from 'react';

interface ChatComposerProps {
  readonly server: {
    readonly submit: (draft: string) => Promise<{ readonly id: string }>;
  };
}

/**
 * Browser-owned composer state with an explicit capability for publishing
 * messages into the server-owned, application-scoped chat reducer.
 */
export function ChatComposer({ server }: ChatComposerProps) {
  const [draft, setDraft] = useState('');
  const [savedId, setSavedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = draft.trim();

    if (text.length === 0 || submitting) {
      return;
    }

    setSubmitting(true);
    setError(null);
    setSavedId(null);

    try {
      const result = await server.submit(text);
      setSavedId(result.id);
      setDraft('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to send message.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-2">
      <div className="flex gap-2">
        <label htmlFor="chat-message" className="sr-only">
          Message
        </label>
        <input
          id="chat-message"
          value={draft}
          onChange={(event) => setDraft(event.currentTarget.value)}
          placeholder="Write a shared message…"
          disabled={submitting}
          className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
        />
        <button
          type="submit"
          disabled={submitting || draft.trim().length === 0}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50"
        >
          {submitting ? 'Sending…' : 'Send'}
        </button>
      </div>
      {savedId !== null ? (
        <p role="status" className="text-xs text-emerald-700">
          Saved on server · {savedId}
        </p>
      ) : null}
      {error !== null ? (
        <p role="alert" className="text-xs text-red-600">
          {error}
        </p>
      ) : null}
    </form>
  );
}
