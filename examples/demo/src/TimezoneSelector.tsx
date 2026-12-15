'use client';

import { useSyncState } from '@react-live-view/runtime/client';
import { useAtom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import { useEffect } from 'react';

import { DEFAULT_TIME_ZONE, isTimeZone, type TimeZone, timeZones } from './timeZones.js';

const timeZoneAtom = atomWithStorage<TimeZone>('rlv-demo-timezone', DEFAULT_TIME_ZONE);

interface TimezoneSelectorProps {
  readonly initialTimeZone: TimeZone;
}

/**
 * Browser-side timezone selector.
 *
 * Jotai owns the persisted browser preference. The synchronized state
 * binding forwards changes to the authoritative server component.
 */
export const TimezoneSelector = ({ initialTimeZone }: TimezoneSelectorProps) => {
  const [storedTimeZone, setStoredTimeZone] = useAtom(timeZoneAtom);

  const [synchronizedTimeZone, setSynchronizedTimeZone] = useSyncState(initialTimeZone, {
    id: 'demo:timezone',
  });

  const selectedTimeZone = isTimeZone(storedTimeZone) ? storedTimeZone : DEFAULT_TIME_ZONE;

  useEffect(() => {
    if (storedTimeZone !== selectedTimeZone) {
      setStoredTimeZone(selectedTimeZone);
    }
  }, [storedTimeZone, selectedTimeZone, setStoredTimeZone]);

  useEffect(() => {
    setSynchronizedTimeZone(selectedTimeZone);
  }, [selectedTimeZone, setSynchronizedTimeZone]);

  return (
    <div className="flex flex-col gap-2 text-left">
      <label htmlFor="timezone" className="text-sm font-medium text-slate-600">
        Time zone
      </label>

      <select
        id="timezone"
        value={selectedTimeZone}
        onChange={(event) => setStoredTimeZone(event.currentTarget.value as TimeZone)}
        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200"
      >
        {timeZones.map((timeZone) => (
          <option key={timeZone.value} value={timeZone.value}>
            {timeZone.label}
          </option>
        ))}
      </select>

      <p className="text-xs text-slate-500">Browser preference: {selectedTimeZone}</p>

      <p className="text-xs text-slate-500">Synchronized server state: {synchronizedTimeZone}</p>
    </div>
  );
};
