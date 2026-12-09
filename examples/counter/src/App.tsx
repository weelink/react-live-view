
// biome-ignore lint/correctness/noUnusedImports: TODO
import React, { useEffect, useState } from 'react';

/**
 * The Counter example application.
 *
 * This component runs on the server. Its state and event handlers
 * are managed by the React Live View server runtime.
 */
function App() {
  const [count, setCount] = useState(0);
  const [date, setDate] = useState(new Date());

  useEffect(() => {
    const id = setInterval(() => setDate(new Date()), 1000);

    return () => clearInterval(id);
  }, [])

  return (
    <html lang="nl">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>React Live View - Counter</title>
      </head>
      <body>
        <main>
          <h1>React Live View</h1>

          <h2>Timer</h2>
          <p>
            Huidige tijd is: {date.toISOString()}
          </p>

          <h2>Counter</h2>

          <p>
            Huidige waarde: <strong>{count}</strong>
          </p>

          <button
            type="button"
            onClick={() => setCount((current) => current - 1)}
          >
            -
          </button>

          {' '}

          <button
            type="button"
            onClick={() => setCount((current) => current + 1)}
          >
            +
          </button>

          {' '}

          <button
            type="button"
            onClick={() => setCount(0)}
          >
            Reset
          </button>
        </main>
      </body>
    </html>
  );
}

export default App;
