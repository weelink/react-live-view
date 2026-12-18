import { describe, expect, it, vi } from 'vitest';
import { HostTreeStore } from '../../src/client/HostTreeStore.js';
import type { HostTreeSnapshot } from '../../src/protocol/HostTreeSchema.js';
import type { HostTreeCommitMessage } from '../../src/protocol/MessageSchema.js';

const emptySnapshot: HostTreeSnapshot = { root: [] };

const makeCommit = (hostRevision: number, mutations: HostTreeCommitMessage['mutations']): HostTreeCommitMessage => ({
  protocolVersion: 1,
  type: 'host-tree-commit',
  commitId: `commit-${hostRevision}`,
  hostRevision,
  mutations,
});

describe('HostTreeStore', () => {
  it('applies a complete commit and publishes one notification', () => {
    const store = new HostTreeStore(emptySnapshot);
    const listener = vi.fn();
    store.subscribe(listener);

    const result = store.applyCommit(
      makeCommit(1, [
        {
          type: 'insert',
          parentId: 'root',
          beforeNodeId: null,
          node: {
            id: 'div-1',
            type: 'element',
            tagName: 'div',
            props: { title: 'Greeting' },
            events: [],
            children: [],
          },
        },
        {
          type: 'insert',
          parentId: 'div-1',
          beforeNodeId: null,
          node: {
            id: 'text-1',
            type: 'text',
            value: 'Hello',
          },
        },
      ])
    );

    expect(result).toEqual({ status: 'applied' });
    expect(store.getRevision()).toBe(1);
    expect(store.getSnapshot()).toEqual({
      root: [
        {
          id: 'div-1',
          type: 'element',
          tagName: 'div',
          props: { title: 'Greeting' },
          events: [],
          children: [
            {
              id: 'text-1',
              type: 'text',
              value: 'Hello',
            },
          ],
        },
      ],
    });
    expect(listener).toHaveBeenCalledOnce();
  });

  it('applies property, event-binding, and text updates', () => {
    const initialSnapshot: HostTreeSnapshot = {
      root: [
        {
          id: 'button-1',
          type: 'element',
          tagName: 'button',
          props: { title: 'Before' },
          events: [{ id: 'button-1:onClick', propName: 'onClick' }],
          children: [{ id: 'text-1', type: 'text', value: 'Before' }],
        },
      ],
    };

    const store = new HostTreeStore(initialSnapshot);

    const result = store.applyCommit(
      makeCommit(1, [
        {
          type: 'update',
          nodeId: 'button-1',
          set: { disabled: true },
          remove: ['title'],
          events: [{ id: 'button-1:onChange', propName: 'onChange' }],
        },
        {
          type: 'update-text',
          nodeId: 'text-1',
          value: 'After',
        },
      ])
    );

    expect(result).toEqual({ status: 'applied' });
    expect(store.getSnapshot()).toEqual({
      root: [
        {
          id: 'button-1',
          type: 'element',
          tagName: 'button',
          props: { disabled: true },
          events: [{ id: 'button-1:onChange', propName: 'onChange' }],
          children: [{ id: 'text-1', type: 'text', value: 'After' }],
        },
      ],
    });
  });

  it('ignores duplicate and stale commits', () => {
    const store = new HostTreeStore(emptySnapshot);

    const commit = makeCommit(1, [
      {
        type: 'insert',
        parentId: 'root',
        beforeNodeId: null,
        node: {
          id: 'node-1',
          type: 'text',
          value: 'One',
        },
      },
    ]);

    expect(store.applyCommit(commit)).toEqual({ status: 'applied' });
    const snapshotAfterFirstCommit = store.getSnapshot();

    expect(store.applyCommit(commit)).toEqual({ status: 'ignored' });
    expect(store.getSnapshot()).toBe(snapshotAfterFirstCommit);
    expect(store.getRevision()).toBe(1);
  });

  it('reports a revision gap without changing the current state', () => {
    const store = new HostTreeStore(emptySnapshot);

    const result = store.applyCommit(makeCommit(2, []));

    expect(result).toEqual({ status: 'revision-gap' });
    expect(store.getRevision()).toBe(0);
    expect(store.getSnapshot()).toEqual(emptySnapshot);
  });

  it('does not publish partial mutations when a commit fails', () => {
    const store = new HostTreeStore(emptySnapshot);
    const listener = vi.fn();
    store.subscribe(listener);

    expect(() =>
      store.applyCommit(
        makeCommit(1, [
          {
            type: 'insert',
            parentId: 'root',
            beforeNodeId: null,
            node: {
              id: 'node-1',
              type: 'text',
              value: 'Temporary',
            },
          },
          {
            type: 'remove',
            nodeId: 'missing-node',
          },
        ])
      )
    ).toThrow('Host Tree commit at revision 1 could not be applied.');

    expect(store.getRevision()).toBe(0);
    expect(store.getSnapshot()).toEqual(emptySnapshot);
    expect(listener).not.toHaveBeenCalled();
  });

  it('applies a snapshot at the current revision and ignores an older snapshot', () => {
    const store = new HostTreeStore(emptySnapshot);

    const currentSnapshot: HostTreeSnapshot = {
      root: [
        {
          id: 'main-1',
          type: 'element',
          tagName: 'main',
          props: {},
          events: [],
          children: [],
        },
      ],
    };

    expect(
      store.applySnapshot({
        protocolVersion: 1,
        type: 'host-tree-snapshot',
        hostRevision: 0,
        snapshot: currentSnapshot,
      })
    ).toEqual({ status: 'applied' });

    expect(
      store.applySnapshot({
        protocolVersion: 1,
        type: 'host-tree-snapshot',
        hostRevision: 0,
        snapshot: emptySnapshot,
      })
    ).toEqual({ status: 'applied' });

    expect(
      store.applySnapshot({
        protocolVersion: 1,
        type: 'host-tree-snapshot',
        hostRevision: -1,
        snapshot: currentSnapshot,
      })
    ).toEqual({ status: 'ignored' });

    expect(store.getRevision()).toBe(0);
    expect(store.getSnapshot()).toEqual(emptySnapshot);
  });
  it('applies server capability metadata updates to a Client Component snapshot', () => {
    const initialSnapshot: HostTreeSnapshot = {
      root: [
        {
          id: 'client-1',
          type: 'client-component',
          componentId: 'rlv-client:Composer.tsx#default',
          props: {},
          serverMethods: ['submit'],
          children: [],
        },
      ],
    };
    const store = new HostTreeStore(initialSnapshot);

    expect(store.getSnapshot().root[0]).toMatchObject({
      type: 'client-component',
      serverMethods: ['submit'],
    });

    expect(
      store.applyCommit(
        makeCommit(1, [
          {
            type: 'update',
            nodeId: 'client-1',
            set: {},
            remove: [],
            serverMethods: [],
          },
        ])
      )
    ).toEqual({ status: 'applied' });

    expect(store.getSnapshot().root[0]).toEqual({
      id: 'client-1',
      type: 'client-component',
      componentId: 'rlv-client:Composer.tsx#default',
      props: {},
      children: [],
    });
  });

});