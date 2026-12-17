// biome-ignore lint/correctness/noUnusedImports: TODO
import React, { useState } from 'react';
import { useSyncReducer } from '@react-live-view/runtime';
import { countLabel } from './label';

/**
 * Minimal full-document application used by the Vite integration tests.
 */
const App = () => {
  const [count, setCount] = useState(0);
  const [userId] = useSyncReducer((state: string, _action: { readonly type: 'noop' }) => state, 'anonymous', 'user', {
    id: 'vite-test-user',
  });

  return (
    <html lang="en">
      <head>
        <title>React Live View integration test</title>
      </head>
      <body>
        <p>User: {userId}</p>
        <button
          type="button"
          onClick={() => {
            setCount((current) => current + 1);
          }}
        >
          {countLabel}: {count}
        </button>
      </body>
    </html>
  );
};

export default App;
