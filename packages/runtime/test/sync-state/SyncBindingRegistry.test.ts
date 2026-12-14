import { describe, expect, it, vi } from 'vitest';

import type { SyncBinding } from '../../src/sync-state/SyncBinding.js';
import { createSyncBindingId } from '../../src/sync-state/SyncBindingId.js';
import { SyncBindingRegistry } from '../../src/sync-state/SyncBindingRegistry.js';

const makeBinding = (id = createSyncBindingId()): SyncBinding => ({
  id,
  dispose: vi.fn(),
});

describe('SyncBindingRegistry', () => {
  it('creates unique opaque binding identifiers', () => {
    const first = createSyncBindingId();
    const second = createSyncBindingId();

    expect(first).toMatch(/^sync_/);
    expect(second).toMatch(/^sync_/);
    expect(first).not.toBe(second);
  });

  it('activates and retrieves a binding', () => {
    const registry = new SyncBindingRegistry();
    const binding = makeBinding();

    registry.activate(binding);

    expect(registry.size).toBe(1);
    expect(registry.has(binding.id)).toBe(true);
    expect(registry.get(binding.id)).toBe(binding);
  });

  it('allows activating the same binding instance more than once', () => {
    const registry = new SyncBindingRegistry();
    const binding = makeBinding();

    registry.activate(binding);
    registry.activate(binding);

    expect(registry.size).toBe(1);
    expect(registry.get(binding.id)).toBe(binding);
  });

  it('rejects a different binding with an already active identifier', () => {
    const registry = new SyncBindingRegistry();
    const id = createSyncBindingId();
    const first = makeBinding(id);
    const second = makeBinding(id);

    registry.activate(first);

    expect(() => registry.activate(second)).toThrow(`A synchronized state binding with ID "${id}" is already active.`);

    expect(registry.get(id)).toBe(first);
    expect(registry.size).toBe(1);
  });

  it('deactivates and disposes an active binding', () => {
    const registry = new SyncBindingRegistry();
    const binding = makeBinding();

    registry.activate(binding);

    expect(registry.deactivate(binding)).toBe(true);
    expect(binding.dispose).toHaveBeenCalledOnce();
    expect(registry.has(binding.id)).toBe(false);
    expect(registry.size).toBe(0);
  });

  it('does not dispose a binding more than once', () => {
    const registry = new SyncBindingRegistry();
    const binding = makeBinding();

    registry.activate(binding);

    expect(registry.deactivate(binding)).toBe(true);
    expect(registry.deactivate(binding)).toBe(false);

    expect(binding.dispose).toHaveBeenCalledOnce();
  });

  it('does not let a stale binding deactivate another instance', () => {
    const registry = new SyncBindingRegistry();
    const id = createSyncBindingId();
    const staleBinding = makeBinding(id);
    const activeBinding = makeBinding(id);

    registry.activate(staleBinding);
    registry.deactivate(staleBinding);
    registry.activate(activeBinding);

    expect(registry.deactivate(staleBinding)).toBe(false);
    expect(staleBinding.dispose).toHaveBeenCalledOnce();
    expect(activeBinding.dispose).not.toHaveBeenCalled();
    expect(registry.get(id)).toBe(activeBinding);
  });

  it('disposes all active bindings and empties the registry', () => {
    const registry = new SyncBindingRegistry();
    const first = makeBinding();
    const second = makeBinding();

    registry.activate(first);
    registry.activate(second);

    registry.disposeAll();

    expect(first.dispose).toHaveBeenCalledOnce();
    expect(second.dispose).toHaveBeenCalledOnce();
    expect(registry.size).toBe(0);
    expect(registry.has(first.id)).toBe(false);
    expect(registry.has(second.id)).toBe(false);
  });

  it('continues disposing bindings when one disposal fails', () => {
    const registry = new SyncBindingRegistry();
    const error = new Error('Disposal failed.');
    const first = makeBinding();
    const second = makeBinding();

    vi.mocked(first.dispose).mockImplementation(() => {
      throw error;
    });

    registry.activate(first);
    registry.activate(second);

    expect(() => registry.disposeAll()).toThrow(
      new AggregateError([error], 'Failed to dispose synchronized state bindings.')
    );

    expect(first.dispose).toHaveBeenCalledOnce();
    expect(second.dispose).toHaveBeenCalledOnce();
    expect(registry.size).toBe(0);
  });

  it('allows disposing an already empty registry', () => {
    const registry = new SyncBindingRegistry();

    expect(() => registry.disposeAll()).not.toThrow();
    expect(() => registry.disposeAll()).not.toThrow();
    expect(registry.size).toBe(0);
  });
});
