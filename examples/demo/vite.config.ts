import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { TLSSocket } from 'node:tls';
import { reactLiveView } from '@react-live-view/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type Plugin } from 'vite';

const visitorCookieName = 'rlv_demo_visitor';
const visitorCookieSecret = randomBytes(32);

const signVisitorId = (visitorId: string): string =>
  createHmac('sha256', visitorCookieSecret).update(visitorId).digest('base64url');

const readVisitorId = (cookieHeader: string | undefined): string | null => {
  const cookie = cookieHeader
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${visitorCookieName}=`))
    ?.slice(visitorCookieName.length + 1);

  if (cookie === undefined) {
    return null;
  }

  const separator = cookie.lastIndexOf('.');
  if (separator === -1) {
    return null;
  }

  const visitorId = cookie.slice(0, separator);
  const signature = cookie.slice(separator + 1);

  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(visitorId)) {
    return null;
  }

  const expected = Buffer.from(signVisitorId(visitorId), 'base64url');
  const actual = Buffer.from(signature, 'base64url');

  return actual.length === expected.length && timingSafeEqual(actual, expected) ? visitorId : null;
};

/**
 * Gives each browser profile a server-issued, signed anonymous visitor ID.
 * This is a demo identity, not an authenticated account identity.
 */
const demoVisitorCookie = (): Plugin => ({
  name: 'react-live-view-demo-visitor-cookie',
  configureServer(server) {
    // Register before React Live View's document middleware so the identity
    // header and Set-Cookie response are present for the initial document.
    server.middlewares.use((request, response, next) => {
      const acceptsHtml = request.headers.accept === undefined || request.headers.accept.includes('text/html');

      if (request.method !== 'GET' || !acceptsHtml) {
        next();
        return;
      }

      const existingVisitorId = readVisitorId(request.headers.cookie);
      const visitorId = existingVisitorId ?? randomUUID();

      // Overwrite any browser-supplied value. resolveUser only reads this
      // server-populated header after this middleware has run.
      request.headers['x-demo-visitor-id'] = visitorId;

      if (existingVisitorId === null) {
        const signature = signVisitorId(visitorId);
        const secure = request.socket instanceof TLSSocket ? '; Secure' : '';
        response.setHeader(
          'Set-Cookie',
          `${visitorCookieName}=${visitorId}.${signature}; HttpOnly; SameSite=Lax; Path=/; Max-Age=31536000${secure}`
        );
      }

      next();
    });
  },
});

export default defineConfig({
  ssr: {
    external: ['@react-live-view/runtime'],
  },
  plugins: [
    tailwindcss(),
    demoVisitorCookie(),
    reactLiveView({
      entry: './src/App.tsx',
      // The visitor ID is validated and populated by demoVisitorCookie above.
      resolveUser: (request) => request.headers.get('x-demo-visitor-id'),
    }),
  ],
});
