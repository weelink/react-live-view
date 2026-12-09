/** biome-ignore-all lint/suspicious/noArrayIndexKey: This is just a demo */

// biome-ignore lint/correctness/noUnusedImports: TODO
import React, { useEffect, useState } from 'react';

/**
 * The React Live View-demo.
 *
 * This component runs on the server. React Live View handles the state,
 * event handlers, and periodic updates, and pushes changes to the browser.
 */
function App() {
  const [count, setCount] = useState(0);
  const [date, setDate] = useState(() => new Date());

  useEffect(() => {
    const intervalId = setInterval(() => {
      setDate(new Date());
    }, 1000);

    return () => clearInterval(intervalId);
  }, []);

  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Amsterdam',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);

  const getPart = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);

  const hours = getPart('hour');
  const minutes = getPart('minute');
  const seconds = getPart('second');

  const hourAngle = (hours % 12) * 30 + minutes * 0.5;
  const minuteAngle = minutes * 6 + seconds * 0.1;
  const secondAngle = seconds * 6;

  const time = [hours, minutes, seconds].map((part) => String(part).padStart(2, '0')).join(':');

  const formattedDate = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Amsterdam',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date);

  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>React Live View - Demo</title>
      </head>
      <body
        style={{
          margin: 0,
          backgroundColor: '#f1f5f9',
          color: '#172033',
          fontFamily: 'system-ui, sans-serif',
        }}
      >
        <main
          style={{
            maxWidth: '42rem',
            margin: '0 auto',
            padding: '3rem 1.5rem',
          }}
        >
          <header style={{ textAlign: 'center', marginBottom: '2.5rem' }}>
            <h1>React Live View</h1>
            <p>A small demonstration of server-driven React.</p>
          </header>

          <section
            style={{
              backgroundColor: '#ffffff',
              borderRadius: '1rem',
              padding: '2rem',
              marginBottom: '1.5rem',
              textAlign: 'center',
              boxShadow: '0 4px 20px rgb(15 23 42 / 6%)',
            }}
          >
            <h2>The clock</h2>

            <svg
              viewBox="0 0 200 200"
              role="img"
              aria-label={`The time is ${time}`}
              style={{ width: 'min(100%, 18rem)', height: 'auto' }}
            >
              <circle cx="100" cy="100" r="94" fill="#ffffff" stroke="#cbd5e1" strokeWidth="2" />

              {Array.from({ length: 60 }, (_, index) => {
                const major = index % 5 === 0;

                return (
                  <line
                    key={index}
                    x1="100"
                    y1={major ? 12 : 14}
                    x2="100"
                    y2={major ? 23 : 19}
                    stroke={major ? '#334155' : '#94a3b8'}
                    strokeWidth={major ? 2.5 : 1}
                    transform={`rotate(${index * 6} 100 100)`}
                  />
                );
              })}

              <line
                x1="100"
                y1="100"
                x2="100"
                y2="59"
                stroke="#172033"
                strokeWidth="6"
                strokeLinecap="round"
                transform={`rotate(${hourAngle} 100 100)`}
              />

              <line
                x1="100"
                y1="100"
                x2="100"
                y2="38"
                stroke="#475569"
                strokeWidth="4"
                strokeLinecap="round"
                transform={`rotate(${minuteAngle} 100 100)`}
              />

              <line
                x1="100"
                y1="112"
                x2="100"
                y2="27"
                stroke="#dc2626"
                strokeWidth="1.5"
                strokeLinecap="round"
                transform={`rotate(${secondAngle} 100 100)`}
              />

              <circle cx="100" cy="100" r="4" fill="#dc2626" />
            </svg>

            <p
              style={{
                fontSize: '2rem',
                fontWeight: 600,
                fontVariantNumeric: 'tabular-nums',
                margin: '1rem 0 0.25rem',
              }}
            >
              {time}
            </p>

            <p style={{ color: '#64748b', margin: 0 }}>{formattedDate}</p>
          </section>

          <section
            style={{
              backgroundColor: '#ffffff',
              borderRadius: '1rem',
              padding: '2rem',
              textAlign: 'center',
              boxShadow: '0 4px 20px rgb(15 23 42 / 6%)',
            }}
          >
            <h2>The counter</h2>

            <p style={{ color: '#64748b' }}>Current value</p>

            <p
              style={{
                fontSize: '3rem',
                fontWeight: 700,
                fontVariantNumeric: 'tabular-nums',
                margin: '0 0 1.5rem',
              }}
            >
              {count}
            </p>

            <div
              style={{
                display: 'flex',
                justifyContent: 'center',
                gap: '0.75rem',
                flexWrap: 'wrap',
              }}
            >
              <button type="button" onClick={() => setCount((current) => current - 1)}>
                Decrement
              </button>

              <button type="button" onClick={() => setCount((current) => current + 1)}>
                Increment
              </button>

              <button type="button" onClick={() => setCount(0)}>
                Reset
              </button>
            </div>
          </section>

          <footer
            style={{
              textAlign: 'center',
              color: '#64748b',
              fontSize: '0.875rem',
              marginTop: '2rem',
            }}
          >
            Made possible by React Live View
          </footer>
        </main>
      </body>
    </html>
  );
}

export default App;
