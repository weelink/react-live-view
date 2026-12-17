import type { TimeZone } from './timeZones.js';

interface TimezoneSelectorProps {
  readonly timeZone: TimeZone;
  readonly onSelect: (timeZone: TimeZone) => void;
}

/** Server-rendered control for the current user's shared timezone preference. */
export const TimezoneSelector = ({ timeZone, onSelect }: TimezoneSelectorProps) => (
  <div className="flex flex-col gap-2 text-left">
    <label htmlFor="timezone" className="text-sm font-medium text-slate-600">
      Time zone
    </label>

    <select
      id="timezone"
      value={timeZone}
      onChange={(event) => onSelect(event.currentTarget.value as TimeZone)}
      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200"
    >
      <option value="Europe/Amsterdam">Amsterdam</option>
      <option value="America/New_York">New York</option>
      <option value="Asia/Tokyo">Tokyo</option>
    </select>

    <p className="text-xs text-slate-500">User-scoped reducer: {timeZone}</p>
  </div>
);
