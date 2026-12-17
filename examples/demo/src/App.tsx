import { useSyncReducer, useSyncState } from '@react-live-view/runtime';
import { useEffect, useRef, useState } from 'react';

import { ChatComposer } from './ChatComposer.js';
import { DemoStyles } from './DemoStyles.js';
import {
  chatReducer,
  timezoneReducer,
  workspaceReducer,
  workspaces,
  type ChatAction,
  type ChatMessage,
  type ChatSubmission,
  type ChatSubmissionResult,
  type TimezoneUpdate,
} from './demoState.js';
import { TimezoneSelector } from './TimezoneSelector.js';
import { DEFAULT_TIME_ZONE } from './timeZones.js';

/**
 * The demo puts each reducer scope next to a concrete UI feature:
 *
 * - User: the timezone preference follows the authenticated demo identity.
 * - Browser: the selected workspace belongs only to this document Session.
 * - Application: the chat transcript is shared by all Sessions in this handler.
 *
 * Client Components send small commands through Session-local useSyncState
 * bindings. The server applies those commands to the appropriate reducer.
 */
function App() {
  const [timeZone, dispatchTimezone] = useSyncReducer(
    timezoneReducer,
    DEFAULT_TIME_ZONE,
    'user',
    { id: 'demo:timezone' }
  );
  const [workspace, dispatchWorkspace] = useSyncReducer(
    workspaceReducer,
    'Inbox',
    'browser'
  );
  const [messages, dispatchChat] = useSyncReducer<readonly ChatMessage[], ChatAction>(
    chatReducer,
    [],
    'application',
    { id: 'demo:chat' }
  );

  const [timezoneUpdate] = useSyncState<TimezoneUpdate | null>(null, {
    id: 'demo:timezone-update',
  });
  const [chatSubmission] = useSyncState<ChatSubmission | null>(null, {
    id: 'demo:chat-submission',
  });
  const [, setChatSubmissionResult] = useSyncState<ChatSubmissionResult | null>(null, {
    id: 'demo:chat-submission-result',
  });

  const processedTimezoneUpdate = useRef<string | null>(null);
  const processedChatSubmission = useRef<string | null>(null);

  const [date, setDate] = useState(() => new Date());

  useEffect(() => {
    const intervalId = setInterval(() => {
      setDate(new Date());
    }, 1000);

    return () => clearInterval(intervalId);
  }, []);

  useEffect(() => {
    if (timezoneUpdate === null || processedTimezoneUpdate.current === timezoneUpdate.id) {
      return;
    }

    processedTimezoneUpdate.current = timezoneUpdate.id;

    void dispatchTimezone({
      type: 'set',
      timeZone: timezoneUpdate.timeZone,
    }).catch((error: unknown) => {
      console.error('[demo] Failed to update the shared timezone preference.', error);
    });
  }, [timezoneUpdate, dispatchTimezone]);

  useEffect(() => {
    if (chatSubmission === null || processedChatSubmission.current === chatSubmission.id) {
      return;
    }

    processedChatSubmission.current = chatSubmission.id;

    const message: ChatMessage = {
      id: chatSubmission.id,
      author: 'Demo visitor',
      body: chatSubmission.body,
      kind: chatSubmission.kind,
      createdAt: new Date().toISOString(),
    };

    void dispatchChat({
      type: 'message-added',
      message,
    }).then(
      () => {
        setChatSubmissionResult({
          id: chatSubmission.id,
          status: 'accepted',
        });
      },
      (error: unknown) => {
        console.error('[demo] Failed to dispatch a chat message.', error);
        setChatSubmissionResult({
          id: chatSubmission.id,
          status: 'rejected',
          message: 'The server could not add this message. Please try again.',
        });
      }
    );
  }, [chatSubmission, dispatchChat, setChatSubmissionResult]);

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
        <meta name="color-scheme" content="light" />
        <title>React Live View - Demo</title>
      </head>

      <body className="min-h-screen bg-slate-100 font-sans text-slate-900 antialiased">
        <DemoStyles />
        <main className="mx-auto flex min-h-screen max-w-5xl flex-col gap-8 px-6 py-10 md:py-14">
          <header className="text-center">
            <p className="mb-3 text-sm font-semibold uppercase tracking-[0.2em] text-indigo-600">
              Server-driven React
            </p>
            <h1 className="text-4xl font-bold tracking-tight">React Live View</h1>
            <p className="mx-auto mt-3 max-w-2xl text-slate-600">
              Three reducer scopes, one Session-aware runtime, and a browser-side form library.
            </p>
          </header>

          <section className="grid gap-6 md:grid-cols-[1.1fr_0.9fr]">
            <article className="flex flex-col items-center rounded-2xl bg-white p-8 shadow-sm ring-1 ring-slate-200">
              <div className="mb-6 flex w-full items-center justify-between">
                <h2 className="text-lg font-semibold">User preference</h2>
                <span className="rounded-full bg-sky-50 px-3 py-1 text-xs font-semibold text-sky-700">
                  user scope
                </span>
              </div>

              <svg viewBox="0 0 200 200" role="img" aria-label={`The time is ${time}`} className="h-56 w-56">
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

              <p className="mt-4 text-4xl font-semibold tabular-nums">{time}</p>
              <p className="mt-1 text-sm text-slate-500">{formattedDate}</p>

              <div className="mt-6 w-full max-w-sm border-t border-slate-100 pt-5">
                <TimezoneSelector initialTimeZone={timeZone} />
              </div>
              <p className="mt-3 text-xs text-slate-400">
                Shared by Sessions with the same resolved user identity.
              </p>
            </article>

            <article className="flex flex-col rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
              <div className="mb-4 flex items-center justify-between gap-3">
                <h2 className="text-lg font-semibold">Workspace</h2>
                <span className="rounded-full bg-violet-50 px-3 py-1 text-xs font-semibold text-violet-700">
                  browser scope
                </span>
              </div>
              <p className="mb-5 text-sm text-slate-600">
                This selection belongs to this browser Session. Open the demo in another tab to get an independent
                workspace selection.
              </p>

              <div className="grid grid-cols-3 gap-2">
                {workspaces.map((item) => (
                  <button
                    key={item}
                    type="button"
                    aria-pressed={workspace === item}
                    onClick={() => {
                      void dispatchWorkspace({ type: 'select', workspace: item }).catch((error: unknown) => {
                        console.error('[demo] Failed to select a workspace.', error);
                      });
                    }}
                    className={`rounded-lg border px-2 py-3 text-sm font-medium transition focus:outline-none focus:ring-2 focus:ring-violet-200 ${
                      workspace === item
                        ? 'border-violet-600 bg-violet-50 text-violet-800'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {item}
                  </button>
                ))}
              </div>

              <div className="mt-auto rounded-xl bg-slate-50 p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Active in this tab</p>
                <p className="mt-1 text-xl font-semibold">{workspace}</p>
              </div>
            </article>
          </section>

          <section className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200 md:p-8">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-xl font-semibold">Shared chat</h2>
                <p className="mt-1 text-sm text-slate-600">
                  Every Session created by this document handler sees the same transcript.
                </p>
              </div>
              <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
                application scope
              </span>
            </div>

            <div className="mb-6 flex flex-col gap-3" aria-live="polite">
              {messages.length === 0 ? (
                <p className="rounded-xl border border-dashed border-slate-300 px-4 py-8 text-center text-sm text-slate-500">
                  No messages yet. Send the first message to see application-scoped state in action.
                </p>
              ) : (
                messages.map((message) => (
                  <article key={message.id} className="rounded-xl bg-slate-50 px-4 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-slate-800">{message.author}</span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                            message.kind === 'question'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-slate-200 text-slate-600'
                          }`}
                        >
                          {message.kind}
                        </span>
                      </div>
                      <time className="text-xs text-slate-400">
                        {new Date(message.createdAt).toLocaleTimeString('en-GB', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </time>
                    </div>
                    <p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-700">{message.body}</p>
                  </article>
                ))
              )}
            </div>

            <div className="border-t border-slate-100 pt-6">
              <ChatComposer />
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-slate-50 p-5">
            <h2 className="text-sm font-semibold text-slate-800">How to see the scopes</h2>
            <div className="mt-3 grid gap-3 text-sm text-slate-600 md:grid-cols-3">
              <p>
                <strong className="text-slate-800">Browser:</strong> select a different workspace in another tab. The
                two tabs keep independent selections.
              </p>
              <p>
                <strong className="text-slate-800">User:</strong> change the time zone in one tab. Other tabs for the
                same demo identity update too.
              </p>
              <p>
                <strong className="text-slate-800">Application:</strong> send a chat message. Every tab connected to
                this document handler sees it.
              </p>
            </div>
            <p className="mt-4 text-xs text-slate-500">
              This demo deliberately resolves every request to one fixed demo identity. Replace that callback with
              your authentication provider's trusted user lookup in a real application.
            </p>
          </section>

          <footer className="mt-auto pt-2 text-center text-sm text-slate-500">
            Made possible by React Live View
          </footer>
        </main>
      </body>
    </html>
  );
}

export default App;
