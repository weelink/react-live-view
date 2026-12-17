import { useSyncState } from '@react-live-view/runtime';
import { useEffect, useState } from 'react';

import { TimezoneSelector } from './TimezoneSelector.js';
import { DEFAULT_TIME_ZONE, type TimeZone } from './timeZones.js';

/**
 * The React Live View demo.
 *
 * The clock and its timezone are rendered by the server.
 * The browser timezone preference is managed by Jotai and synchronized
 * with the server through useSyncState.
 */
function App() {
  const [timeZone] = useSyncState<TimeZone>(DEFAULT_TIME_ZONE, {
    id: 'demo:timezone',
  });

  const [date, setDate] = useState(() => new Date());

  useEffect(() => {
    const intervalId = setInterval(() => {
      setDate(new Date());
    }, 1000);

    return () => clearInterval(intervalId);
  }, []);

  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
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
    timeZone,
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
        <link rel="stylesheet" href="/src/styles.css" precedence="default" />
      </head>

      <body className="min-h-screen bg-slate-100 font-sans text-slate-900 antialiased">
        <main className="mx-auto flex min-h-screen max-w-3xl flex-col px-6 py-12">
          <header className="mb-10 text-center">
            <p className="mb-3 text-sm font-semibold uppercase tracking-[0.2em] text-indigo-600">Server-driven React</p>

            <h1 className="text-4xl font-bold tracking-tight">React Live View</h1>

            <p className="mt-3 text-slate-600">React on the server, familiar libraries in the browser.</p>
          </header>

          <div className="grid gap-6 md:grid-cols-[1fr_0.8fr]">
            <section className="flex flex-col items-center rounded-2xl bg-white p-8 shadow-sm ring-1 ring-slate-200">
              <h2 className="mb-6 text-lg font-semibold">The clock</h2>

              <svg viewBox="0 0 200 200" role="img" aria-label={`The time is ${time}`} className="w-64 h-64">
                <circle cx="100" cy="100" r="94" fill="#ffffff" stroke="#cbd5e1" strokeWidth="2" />

                {Array.from({ length: 60 }, (_, index) => index * 6).map((angle) => {
                  const major = angle % 30 === 0;

                  return (
                    <line
                      key={angle}
                      x1="100"
                      y1={major ? 12 : 14}
                      x2="100"
                      y2={major ? 23 : 19}
                      stroke={major ? '#334155' : '#94a3b8'}
                      strokeWidth={major ? 2.5 : 1}
                      transform={`rotate(${angle} 100 100)`}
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

              <p className="mt-5 text-4xl font-semibold tabular-nums">{time}</p>

              <p className="mt-1 text-sm text-slate-500">{formattedDate}</p>

              <p className="mt-3 rounded-full bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700">{timeZone}</p>
            </section>

            <section className="flex flex-col justify-center rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
              <h2 className="mb-5 text-lg font-semibold">Preferences</h2>

              <TimezoneSelector initialTimeZone={timeZone} />
            </section>
          </div>

          <footer className="mt-auto pt-10 text-center text-sm text-slate-500">Made possible by React Live View</footer>
        </main>
      </body>
    </html>
  );
}

export default App;
