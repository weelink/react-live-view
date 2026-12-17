import { useSyncReducer } from '@react-live-view/runtime';

import { DEFAULT_TIME_ZONE, isTimeZone, type TimeZone, timeZones } from './timeZones.js';

type TimeZoneAction = {
  readonly type: 'select';
  readonly timeZone: TimeZone;
};

const timeZoneReducer = (state: TimeZone, action: TimeZoneAction): TimeZone => {
  switch (action.type) {
    case 'select':
      return action.timeZone;
  }
};

/**
 * The timezone preference is shared by Sessions belonging to the same
 * authenticated user. Each user gets an independent reducer binding.
 */
export const TimezoneSelector = () => {
  const [timeZone, dispatch] = useSyncReducer(timeZoneReducer, DEFAULT_TIME_ZONE, 'user', {
    id: 'demo:timezone',
  });

  return (
    <div className="flex flex-col gap-2 text-left">
      <label htmlFor="timezone" className="text-sm font-medium text-slate-600">
        Time zone
      </label>

      <select
        id="timezone"
        value={timeZone}
        onChange={(event) => {
          const value = event.currentTarget.value;

          if (isTimeZone(value)) {
            void dispatch({ type: 'select', timeZone: value });
          }
        }}
        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200"
      >
        {timeZones.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>

      <p className="text-xs text-slate-500">User-scoped reducer: {timeZone}</p>
    </div>
  );
};
