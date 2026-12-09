type LogDetail = unknown;

const prefixStyle = 'font-weight: bold; color: #2563eb;';
const messageStyle = 'font-weight: normal; color: inherit;';

const write = (
  method: 'info' | 'warn' | 'error',
  emoji: string,
  message: string,
  details: readonly LogDetail[]
): void => {
  console[method](`%c${emoji} [react-live-view]%c ${message}`, prefixStyle, messageStyle, ...details);
};

/** Writes a styled informational message to the browser console. */
export const browserInfo = (message: string, ...details: readonly LogDetail[]): void => {
  write('info', '🟢', message, details);
};

/** Writes a styled lifecycle message to the browser console. */
export const browserLifecycle = (message: string, ...details: readonly LogDetail[]): void => {
  write('info', '🔄', message, details);
};

/** Writes a styled warning to the browser console. */
export const browserWarn = (message: string, ...details: readonly LogDetail[]): void => {
  write('warn', '⚠️', message, details);
};

/** Writes a styled error to the browser console. */
export const browserError = (message: string, ...details: readonly LogDetail[]): void => {
  write('error', '❌', message, details);
};
