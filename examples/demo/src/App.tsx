import { Link, useLocation, useNavigate, useSyncReducer } from '@react-live-view/runtime';
import { useEffect, useState } from 'react';

import { TimezoneSelector } from './TimezoneSelector.js';
import type { TimeZone } from './timeZones.js';

type Workspace = 'overview' | 'projects' | 'activity';
type TimeZoneAction = {
  readonly type: 'select';
  readonly timeZone: TimeZone;
};

const timeZoneReducer = (_state: TimeZone, action: TimeZoneAction): TimeZone => {
  switch (action.type) {
    case 'select':
      return action.timeZone;
  }
};

type WorkspaceAction = {
  readonly type: 'select';
  readonly workspace: Workspace;
};

const workspaceReducer = (_state: Workspace, action: WorkspaceAction): Workspace => {
  switch (action.type) {
    case 'select':
      return action.workspace;
  }
};

interface ChatMessage {
  readonly id: string;
  readonly text: string;
}

type ChatAction = {
  readonly type: 'message/sent';
  readonly message: ChatMessage;
};

const chatReducer = (state: readonly ChatMessage[], action: ChatAction): readonly ChatMessage[] => {
  switch (action.type) {
    case 'message/sent':
      return [...state, action.message].slice(-50);
  }
};

const workspaces: readonly { value: Workspace; label: string }[] = [
  { value: 'overview', label: 'Overview' },
  { value: 'projects', label: 'Projects' },
  { value: 'activity', label: 'Activity' },
];

/**
 * The demo shows all three synchronized reducer ranges:
 * - browser: selected workspace, independent per Session/tab;
 * - user: timezone preference, shared by a user's Sessions;
 * - application: chat messages, shared by all Sessions of this app.
 */
function App() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [workspace, dispatchWorkspace] = useSyncReducer(workspaceReducer, 'overview', 'browser');
  const [timeZone, dispatchTimeZone] = useSyncReducer(timeZoneReducer, 'Europe/Amsterdam', 'user', {
    id: 'demo:timezone',
  });
  const [messages, dispatchChat] = useSyncReducer(chatReducer, [], 'application', {
    id: 'demo:chat',
  });
  const [draft, setDraft] = useState('');
  const [date, setDate] = useState(() => new Date());

  useEffect(() => {
    const intervalId = setInterval(() => setDate(new Date()), 1000);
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

  const sendMessage = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = draft.trim();

    if (text.length === 0) {
      return;
    }

    void dispatchChat({
      type: 'message/sent',
      message: { id: String(Date.now()), text },
    });
    setDraft('');
  };

  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>React Live View - Demo</title>
        <link rel="stylesheet" href="/src/styles.css" precedence="default" />
      </head>

      <body className="min-h-screen bg-slate-100 font-sans text-slate-900 antialiased">
        <main className="mx-auto flex min-h-screen max-w-5xl flex-col px-6 py-12">
          <header className="mb-10 text-center">
            <p className="mb-3 text-sm font-semibold uppercase tracking-[0.2em] text-indigo-600">Server-driven React</p>
            <h1 className="text-4xl font-bold tracking-tight">React Live View</h1>
            <p className="mt-3 text-slate-600">One React model, three reducer sharing scopes.</p>
          </header>

          <nav aria-label="Main navigation" className="mb-8 flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/"
              {...(pathname === '/' ? { 'aria-current': 'page' as const } : {})}
              className={`rounded-lg px-4 py-2 text-sm font-medium ${pathname === '/' ? 'bg-indigo-600 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200'}`}
            >
              Overview
            </Link>
            <Link
              to="/projects"
              {...(pathname === '/projects' ? { 'aria-current': 'page' as const } : {})}
              className={`rounded-lg px-4 py-2 text-sm font-medium ${pathname === '/projects' ? 'bg-indigo-600 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200'}`}
            >
              Projects
            </Link>
            <Link
              to="/settings"
              {...(pathname === '/settings' ? { 'aria-current': 'page' as const } : {})}
              className={`rounded-lg px-4 py-2 text-sm font-medium ${pathname === '/settings' ? 'bg-indigo-600 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200'}`}
            >
              Settings
            </Link>
          </nav>

          {pathname === '/projects' ? (
            <section className="rounded-2xl bg-white p-8 shadow-sm ring-1 ring-slate-200">
              <h2 className="text-xl font-semibold">Projects</h2>
              <p className="mt-2 text-slate-600">This page is selected on the server from the current Session URL.</p>
              <p className="mt-4 rounded-lg bg-slate-50 p-4 text-sm text-slate-600">
                Try browser back and forward, or reload this URL directly. The initial request URL selects this page
                before the first render.
              </p>
            </section>
          ) : pathname === '/settings' ? (
            <section className="rounded-2xl bg-white p-8 shadow-sm ring-1 ring-slate-200">
              <h2 className="text-xl font-semibold">Settings</h2>
              <p className="mt-2 text-slate-600">A server-rendered destination selected by pathname.</p>
              <div className="mt-5 max-w-sm">
                <TimezoneSelector
                  timeZone={timeZone}
                  onSelect={(value) => void dispatchTimeZone({ type: 'select', timeZone: value })}
                />
              </div>
            </section>
          ) : (
            <>
              <div className="mb-5 flex justify-center">
                <button
                  type="button"
                  onClick={() => navigate('/settings')}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white"
                >
                  Navigate to Settings from the server
                </button>
              </div>
              <div className="grid gap-6 lg:grid-cols-2">
                <section className="flex flex-col items-center rounded-2xl bg-white p-8 shadow-sm ring-1 ring-slate-200">
                  <h2 className="mb-6 text-lg font-semibold">Server-rendered clock</h2>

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

                  <p className="mt-5 text-4xl font-semibold tabular-nums">{time}</p>
                  <p className="mt-1 text-sm text-slate-500">{formattedDate}</p>
                  <p className="mt-3 rounded-full bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700">
                    {timeZone}
                  </p>
                </section>

                <section className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
                  <h2 className="mb-4 text-lg font-semibold">Reducer scopes</h2>

                  <div className="mb-5 rounded-xl border border-slate-200 p-4">
                    <div className="flex items-center justify-between gap-3">
                      <h3 className="font-medium">Browser scope</h3>
                      <span className="rounded-full bg-sky-50 px-2 py-1 text-xs text-sky-700">This tab only</span>
                    </div>
                    <label htmlFor="workspace" className="mt-3 block text-sm text-slate-600">
                      Selected workspace
                    </label>
                    <select
                      id="workspace"
                      value={workspace}
                      onChange={(event) => {
                        const value = event.currentTarget.value as Workspace;
                        void dispatchWorkspace({ type: 'select', workspace: value });
                      }}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    >
                      {workspaces.map((item) => (
                        <option key={item.value} value={item.value}>
                          {item.label}
                        </option>
                      ))}
                    </select>
                    <p className="mt-2 text-xs text-slate-500">
                      Open this page in another tab: its workspace starts independently.
                    </p>
                  </div>

                  <div className="mb-5 rounded-xl border border-slate-200 p-4">
                    <div className="flex items-center justify-between gap-3">
                      <h3 className="font-medium">User scope</h3>
                      <span className="rounded-full bg-violet-50 px-2 py-1 text-xs text-violet-700">
                        Same user, all tabs
                      </span>
                    </div>
                    <div className="mt-3">
                      <TimezoneSelector
                        timeZone={timeZone}
                        onSelect={(value) => void dispatchTimeZone({ type: 'select', timeZone: value })}
                      />
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 p-4">
                    <div className="flex items-center justify-between gap-3">
                      <h3 className="font-medium">Application scope</h3>
                      <span className="rounded-full bg-emerald-50 px-2 py-1 text-xs text-emerald-700">
                        All users and tabs
                      </span>
                    </div>
                    <div className="mt-3 max-h-48 space-y-2 overflow-y-auto" aria-live="polite">
                      {messages.length === 0 ? (
                        <p className="text-sm text-slate-500">
                          No messages yet. Send one to share it with every open Session.
                        </p>
                      ) : (
                        messages.map((message) => (
                          <p key={message.id} className="rounded-lg bg-slate-50 px-3 py-2 text-sm">
                            {message.text}
                          </p>
                        ))
                      )}
                    </div>
                    <form onSubmit={sendMessage} className="mt-4 flex gap-2">
                      <label htmlFor="chat-message" className="sr-only">
                        Message
                      </label>
                      <input
                        id="chat-message"
                        value={draft}
                        onChange={(event) => setDraft(event.currentTarget.value)}
                        placeholder="Write a shared message…"
                        className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      />
                      <button
                        type="submit"
                        className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white"
                      >
                        Send
                      </button>
                    </form>
                  </div>
                </section>
              </div>
            </>
          )}

          <footer className="mt-auto pt-10 text-center text-sm text-slate-500">Made possible by React Live View</footer>
        </main>
      </body>
    </html>
  );
}

export default App;
