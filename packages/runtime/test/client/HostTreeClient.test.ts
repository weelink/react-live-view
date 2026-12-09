import { describe, expect, it, vi } from 'vitest';
import { HostTreeClient } from '../../src/client/HostTreeClient.js';
import { HostTreeStore } from '../../src/client/HostTreeStore.js';
import type { HostTreeSnapshot } from '../../src/protocol/HostTreeSchema.js';
import type { HostTreeCommitMessage } from '../../src/protocol/MessageSchema.js';

const emptySnapshot: HostTreeSnapshot = { root: [] };

const makeCommit = (
  hostRevision: number,
  mutations: HostTreeCommitMessage['mutations'] = []
): HostTreeCommitMessage => ({
  protocolVersion: 1,
  type: 'host-tree-commit',
  commitId: `commit-${hostRevision}`,
  hostRevision,
  mutations,
});

const makeClient = () => {
  const send = vi.fn();
  const onError = vi.fn();
  const store = new HostTreeStore(emptySnapshot);
  const client = new HostTreeClient({
    store,
    transport: { send },
    onError,
  });

  return { client, store, send, onError };
};

describe('HostTreeClient', () => {
  it('applies incoming commits to the store', () => {
    const { client, store, send } = makeClient();

    const result = client.receive(
      makeCommit(1, [
        {
          type: 'insert',
          parentId: 'root',
          beforeNodeId: null,
          node: {
            id: 'main-1',
            type: 'element',
            tagName: 'main',
            props: {},
            events: [],
            children: [],
          },
        },
      ])
    );

    expect(result).toEqual({ status: 'applied' });
    expect(store.getRevision()).toBe(1);
    expect(store.getSnapshot().root[0]).toMatchObject({
      id: 'main-1',
      type: 'element',
      tagName: 'main',
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('requests a snapshot when a revision gap is detected', () => {
    const { client, store, send } = makeClient();

    expect(client.receive(makeCommit(2))).toEqual({ status: 'snapshot-requested' });
    expect(client.receive(makeCommit(3))).toEqual({ status: 'snapshot-requested' });

    expect(store.getRevision()).toBe(0);
    expect(send).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledWith({
      protocolVersion: 1,
      type: 'request-host-tree-snapshot',
    });
  });

  it('resumes commit delivery after applying a recovery snapshot', () => {
    const { client, store, send } = makeClient();

    client.receive(makeCommit(2));

    const recoverySnapshot: HostTreeSnapshot = {
      root: [
        {
          id: 'section-1',
          type: 'element',
          tagName: 'section',
          props: {},
          events: [],
          children: [],
        },
      ],
    };

    expect(
      client.receive({
        protocolVersion: 1,
        type: 'host-tree-snapshot',
        hostRevision: 2,
        snapshot: recoverySnapshot,
      })
    ).toEqual({ status: 'applied' });

    expect(store.getRevision()).toBe(2);

    expect(client.receive(makeCommit(3))).toEqual({ status: 'applied' });
    expect(store.getRevision()).toBe(3);
    expect(send).toHaveBeenCalledOnce();
  });

  it('requests a snapshot when a commit cannot be applied', () => {
    const { client, store, send, onError } = makeClient();

    const result = client.receive(
      makeCommit(1, [
        {
          type: 'remove',
          nodeId: 'missing-node',
        },
      ])
    );

    expect(result).toEqual({ status: 'snapshot-requested' });
    expect(store.getRevision()).toBe(0);
    expect(send).toHaveBeenCalledOnce();
    expect(onError).toHaveBeenCalledOnce();
  });

  it('validates JSON messages before processing them', () => {
    const { client, store, send, onError } = makeClient();

    expect(client.receiveJson('{invalid json')).toMatchObject({
      status: 'invalid',
    });

    expect(client.receiveJson(JSON.stringify(makeCommit(1)))).toEqual({ status: 'applied' });

    expect(store.getRevision()).toBe(1);
    expect(send).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledOnce();
  });

  it('ignores messages that are not server Host Tree messages', () => {
    const { client, store, send } = makeClient();

    expect(
      client.receive({
        protocolVersion: 1,
        type: 'request-host-tree-snapshot',
      })
    ).toEqual({ status: 'ignored' });

    expect(store.getRevision()).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });

  it('reports invalid protocol messages without mutating the store', () => {
    const { client, store, send, onError } = makeClient();

    expect(
      client.receive({
        protocolVersion: 999,
        type: 'host-tree-commit',
        commitId: 'invalid',
        hostRevision: 1,
        mutations: [],
      })
    ).toMatchObject({
      status: 'invalid',
    });

    expect(store.getRevision()).toBe(0);
    expect(send).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledOnce();
  });
});
