import { createContext, useContext, useSyncExternalStore } from 'react';
import type { BrowserLocation, LocationStore } from './LocationStore.js';

/** @internal */
export const LocationStoreContext = createContext<LocationStore | null>(null);

/**
 * Returns the current browser pathname and query string for this Session.
 *
 * The value updates when the browser reports a History API navigation.
 *
 * @throws If called outside a React Live View Session.
 */
export const useLocation = (): BrowserLocation => {
  const store = useContext(LocationStoreContext);

  if (store === null) {
    throw new Error('useLocation must be used inside a React Live View Session.');
  }

  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
};
