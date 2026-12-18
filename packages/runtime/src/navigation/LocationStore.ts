/**
 * A normalized browser location shared by one server-side Session.
 */
export interface BrowserLocation {
  readonly pathname: string;
  readonly search: string;
}

/**
 * Session-scoped external store for the browser's current location.
 *
 * The browser remains authoritative for History API changes. The server
 * updates this store only after receiving a location from that browser.
 */
export interface LocationStore {
  readonly getSnapshot: () => BrowserLocation;
  readonly subscribe: (listener: () => void) => () => void;
  readonly set: (location: BrowserLocation) => void;
}

const normalizeLocation = (location: BrowserLocation): BrowserLocation => {
  if (
    typeof location.pathname !== 'string' ||
    !location.pathname.startsWith('/') ||
    typeof location.search !== 'string' ||
    (location.search !== '' && !location.search.startsWith('?'))
  ) {
    throw new TypeError('A browser location must contain an absolute pathname and an optional query string.');
  }

  return Object.freeze({
    pathname: location.pathname,
    search: location.search,
  });
};

/**
 * Creates a location store owned by one Session.
 *
 * @param initialLocation The location from the initial HTTP document request.
 */
export const createLocationStore = (initialLocation: BrowserLocation): LocationStore => {
  let current = normalizeLocation(initialLocation);
  const listeners = new Set<() => void>();

  return {
    getSnapshot: () => current,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set: (location) => {
      const next = normalizeLocation(location);

      if (next.pathname === current.pathname && next.search === current.search) {
        return;
      }

      current = next;

      for (const listener of [...listeners]) {
        listener();
      }
    },
  };
};
