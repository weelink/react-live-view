import { browserError } from './BrowserLogger.js';
import { startBrowserSession } from './client.js';

void startBrowserSession().catch((error: unknown) => {
  browserError('Failed to start browser session.', error);
});
