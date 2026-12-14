/// <reference types="vite/client" />

if (import.meta.env.SSR) {
  throw new Error('A client-only module was evaluated during SSR.');
}

export const clientMarker = 'loaded-in-browser';
