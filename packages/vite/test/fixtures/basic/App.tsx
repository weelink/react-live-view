// biome-ignore lint/correctness/noUnusedImports: TODO
import React, { useState } from 'react';

/**
 * Minimal full-document application used by the Vite integration tests.
 */
const App = () => {
  const [count, setCount] = useState(0);

  return (
    <html lang="en">
      <head>
        <title>React Live View integration test</title>
      </head>
      <body>
        <button
          type="button"
          onClick={() => {
            setCount((current) => current + 1);
          }}
        >
          Count: {count}
        </button>
      </body>
    </html>
  );
};

export default App;
