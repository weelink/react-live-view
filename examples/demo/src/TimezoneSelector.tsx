'use client';

import { useSyncState } from '@react-live-view/runtime/client';
import { useEffect, useState } from 'react';

import type { TimezoneUpdate } from './demoState.js';
import { DEFAULT_TIME_ZONE, isTimeZone, type TimeZone, timeZones } from './timeZones.js';

interface TimezoneSelectorProps {
  readonly initialTimeZone: TimeZone;
}

/**
 * The browser sends preference changes to the server through a Session-local
 * synchronized binding. The server applies them to the authenticated user's
 * reducer, which then updates every Session belonging to that user.
 */
export const TimezoneSelector = ({ initialTimeZone }: TimezoneSelectorProps) => {
  const [, setTimezoneUpdate] = useSyncState<TimezoneUpdate | null>(null, {
    id: 'demo:timezone-update',
  });
  const [selectedTimeZone, setSelectedTimeZone] = useState(initialTimeZone);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setSelectedTimeZone(isTimeZone(initialTimeZone) ? initialTimeZone : DEFAULT_TIME_ZONE);
    setSaving(false);
  }, [initialTimeZone]);

  const handleChange = (value: string): void => {
    if (!isTimeZone(value)) {
      return;
    }

    setSelectedTimeZone(value);
    setSaving(true);
    setTimezoneUpdate({
      id: crypto.randomUUID(),
      timeZone: value,
    });
  };

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor="timezone" className="text-sm font-medium text-slate-700">
        Time zone
      </label>

      <select
        id="timezone"
        value={selectedTimeZone}
        onChange={(event) => handleChange(event.currentTarget.value)}
        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200"
      >
        {timeZones.map((timeZone) => (
          <option key={timeZone.value} value={timeZone.value}>
            {timeZone.label}
          </option>
        ))}
      </select>

      <p className="text-xs text-slate-500">
        {saving ? 'Saving shared user preference…' : 'Shared by every tab signed in as the same user.'}
      </p>
    </div>
  );
};
