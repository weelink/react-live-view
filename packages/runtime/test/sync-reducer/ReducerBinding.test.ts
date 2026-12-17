import { describe, expect, it, vi } from 'vitest';
import { ReducerBinding, ReducerDispatchQueue } from '../../src/sync-reducer/ReducerBinding.js';
import { makeSyncBindingId } from '../../src/sync-state/SyncBindingId.js';

describe('ReducerDispatchQueue', () => {
  it('rejects work when capacity is reached and accepts work again after processing', async () => {
    const queue = new ReducerDispatchQueue(2);
    const first = vi.fn();
    const second = vi.fn();
    const overflow = vi.fn();

    const firstPending = queue.enqueue(first);
    const secondPending = queue.enqueue(second);
    const rejected = queue.enqueue(overflow);

    await expect(rejected).rejects.toThrow('queue is full (capacity: 2)');
    expect(overflow).not.toHaveBeenCalled();

    await Promise.all([firstPending, secondPending]);
    await queue.enqueue(overflow);

    expect(first).toHaveBeenCalledOnce();
    expect(second).toHaveBeenCalledOnce();
    expect(overflow).toHaveBeenCalledOnce();
  });

  it('releases queue capacity when an operation fails', async () => {
    const queue = new ReducerDispatchQueue(1);

    await expect(queue.enqueue(() => {
      throw new Error('operation failed');
    })).rejects.toThrow('operation failed');

    await expect(queue.enqueue(() => undefined)).resolves.toBeUndefined();
  });

  it('requires a positive integer capacity', () => {
    expect(() => new ReducerDispatchQueue(0)).toThrow('positive integer');
    expect(() => new ReducerDispatchQueue(1.5)).toThrow('positive integer');
  });
});

describe('ReducerBinding', () => {
  it('starts with its initial state at revision zero', () => {
    const binding = new ReducerBinding(makeSyncBindingId(), (state: number, action: number) => state + action, 10);

    expect(binding.getSnapshot()).toEqual({
      state: 10,
      revision: 0,
    });

    binding.dispose();
  });

  it('serializes dispatches and publishes a revision for each successful action', async () => {
    const binding = new ReducerBinding(makeSyncBindingId(), (state: number, action: number) => state + action, 0);
    const listener = vi.fn();
    binding.subscribe(listener);

    await Promise.all([binding.dispatch(1), binding.dispatch(2), binding.dispatch(3)]);

    expect(binding.getSnapshot()).toEqual({
      state: 6,
      revision: 3,
    });
    expect(listener).toHaveBeenCalledTimes(3);

    binding.dispose();
  });

  it('keeps the previous state when the reducer throws and processes later actions', async () => {
    const binding = new ReducerBinding(
      makeSyncBindingId(),
      (state: number, action: 'increment' | 'fail') => {
        if (action === 'fail') {
          throw new Error('Reducer failed.');
        }

        return state + 1;
      },
      4
    );

    await expect(binding.dispatch('fail')).rejects.toThrow('Reducer failed.');

    expect(binding.getSnapshot()).toEqual({
      state: 4,
      revision: 0,
    });

    await binding.dispatch('increment');

    expect(binding.getSnapshot()).toEqual({
      state: 5,
      revision: 1,
    });

    binding.dispose();
  });

  it('rejects queued actions after disposal', async () => {
    const binding = new ReducerBinding(makeSyncBindingId(), (state: number, action: number) => state + action, 0);
    const pending = binding.dispatch(1);

    binding.dispose();

    await expect(pending).rejects.toThrow('has been disposed');
    expect(binding.getSnapshot()).toEqual({
      state: 0,
      revision: 0,
    });
  });

  it('isolates subscriber errors from committed actions', async () => {
    const reportError = vi.fn();
    const binding = new ReducerBinding(
      makeSyncBindingId(),
      (state: number, action: number) => state + action,
      0,
      reportError
    );
    const healthySubscriber = vi.fn();

    binding.subscribe(() => {
      throw new Error('Subscriber failed.');
    });
    binding.subscribe(healthySubscriber);

    await expect(binding.dispatch(1)).resolves.toBeUndefined();

    expect(binding.getSnapshot()).toEqual({
      state: 1,
      revision: 1,
    });
    expect(reportError).toHaveBeenCalledOnce();
    expect(healthySubscriber).toHaveBeenCalledOnce();

    binding.dispose();
  });
});
