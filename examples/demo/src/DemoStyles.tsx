'use client';

import { useEffect } from 'react';

/**
 * Load the demo stylesheet after React has hydrated the server-rendered
 * document. Injecting the link before hydration would mutate the <head>
 * outside the Host Tree projection.
 */
export const DemoStyles = () => {
  useEffect(() => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = '/src/styles.css';
    document.head.append(link);

    return () => link.remove();
  }, []);

  return null;
};
