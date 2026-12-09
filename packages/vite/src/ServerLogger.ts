type LogDetail = unknown;

const supportsColor =
  process.env.NO_COLOR === undefined && process.env.FORCE_COLOR !== '0' && Boolean(process.stdout.isTTY);

const colors = {
  blue: '\u001B[34m',
  green: '\u001B[32m',
  yellow: '\u001B[33m',
  red: '\u001B[31m',
  reset: '\u001B[0m',
} as const;

const formatPrefix = (emoji: string, color: keyof typeof colors): string => {
  const prefix = `${emoji} [react-live-view]`;

  return supportsColor ? `${colors[color]}${prefix}${colors.reset}` : prefix;
};

const write = (
  method: 'info' | 'warn' | 'error',
  emoji: string,
  color: keyof typeof colors,
  message: string,
  details: readonly LogDetail[]
): void => {
  console[method](`${formatPrefix(emoji, color)} ${message}`, ...details);
};

/** Writes a styled informational message to the server console. */
export const serverInfo = (message: string, ...details: readonly LogDetail[]): void => {
  write('info', '🟢', 'green', message, details);
};

/** Writes a styled lifecycle message to the server console. */
export const serverLifecycle = (message: string, ...details: readonly LogDetail[]): void => {
  write('info', '🔄', 'blue', message, details);
};

/** Writes a styled warning to the server console. */
export const serverWarn = (message: string, ...details: readonly LogDetail[]): void => {
  write('warn', '⚠️', 'yellow', message, details);
};

/** Writes a styled error to the server console. */
export const serverError = (message: string, ...details: readonly LogDetail[]): void => {
  write('error', '❌', 'red', message, details);
};
