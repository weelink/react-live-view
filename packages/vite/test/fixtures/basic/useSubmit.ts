'use client';

import type { FormEvent } from 'react';

if (typeof window === 'undefined') {
  throw new Error('The client-only submit hook was evaluated outside the browser.');
}

/**
 * Example client-only hook. Its caller and event handler run in the browser.
 */
export const useSubmit = (handleSubmit: () => void) => {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    handleSubmit();
  };
};
