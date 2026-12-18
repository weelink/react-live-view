'use client';

import type { FormEvent } from 'react';

/**
 * Example client-only hook. Its caller and event handler run in the browser.
 */
export const useSubmit = (handleSubmit: () => void) => {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    handleSubmit();
  };
};
