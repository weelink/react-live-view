import { describe, expect, it, vi } from 'vitest';
import { createLocationStore } from '../../src/navigation/LocationStore.js';

describe('LocationStore', () => {
  it('starts with the location from the document request', () => {
    const store = createLocationStore({ pathname: '/users/42', search: '?tab=activity' });

    expect(store.getSnapshot()).toEqual({
      pathname: '/users/42',
      search: '?tab=activity',
    });
  });

  it('notifies subscribers when the location changes', () => {
    const store = createLocationStore({ pathname: '/', search: '' });
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);

    store.set({ pathname: '/inbox', search: '?unread=1' });

    expect(store.getSnapshot()).toEqual({ pathname: '/inbox', search: '?unread=1' });
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    store.set({ pathname: '/settings', search: '' });

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('does not notify when the location is unchanged', () => {
    const store = createLocationStore({ pathname: '/inbox', search: '' });
    const listener = vi.fn();

    store.subscribe(listener);
    store.set({ pathname: '/inbox', search: '' });

    expect(listener).not.toHaveBeenCalled();
  });

  it('rejects invalid locations', () => {
    const store = createLocationStore({ pathname: '/', search: '' });

    expect(() => store.set({ pathname: 'inbox', search: '' })).toThrow(TypeError);
    expect(store.getSnapshot()).toEqual({ pathname: '/', search: '' });
  });
});
