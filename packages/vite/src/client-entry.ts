import { startBrowserSession } from './client.js';

void startBrowserSession().catch((error: unknown) => {
  console.error('Failed to start the Live View browser session.', error);
});
