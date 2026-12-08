import { describe, expect, it } from 'vitest';

import { decodeProtocolMessage, PROTOCOL_VERSION } from '../../src/protocol/MessageSchema.js';

describe('ProtocolMessageSchema', () => {
  it('decodes a snapshot request', () => {
    const result = decodeProtocolMessage({
      protocolVersion: PROTOCOL_VERSION,
      type: 'request-host-tree-snapshot',
    });

    expect(result.ok).toBe(true);
  });

  it('decodes a Host Tree commit', () => {
    const result = decodeProtocolMessage({
      protocolVersion: PROTOCOL_VERSION,
      type: 'host-tree-commit',
      commitId: 'commit-1',
      hostRevision: 1,
      mutations: [
        {
          type: 'insert',
          parentId: 'root',
          beforeNodeId: null,
          node: {
            id: 'node-1',
            type: 'element',
            tagName: 'div',
            props: {},
            events: [],
            children: [],
          },
        },
      ],
    });

    expect(result.ok).toBe(true);
  });

  it('rejects an unsupported protocol version', () => {
    const result = decodeProtocolMessage({
      protocolVersion: 999,
      type: 'request-host-tree-snapshot',
    });

    expect(result.ok).toBe(false);
  });

  it('rejects an unknown message type', () => {
    const result = decodeProtocolMessage({
      protocolVersion: PROTOCOL_VERSION,
      type: 'unknown-message',
    });

    expect(result.ok).toBe(false);
  });

  it('rejects unknown message properties', () => {
    const result = decodeProtocolMessage({
      protocolVersion: PROTOCOL_VERSION,
      type: 'request-host-tree-snapshot',
      unexpected: true,
    });

    expect(result.ok).toBe(false);
  });

  it('rejects an update mutation with overlapping set and remove properties', () => {
    const result = decodeProtocolMessage({
      protocolVersion: PROTOCOL_VERSION,
      type: 'host-tree-commit',
      commitId: 'commit-1',
      hostRevision: 1,
      mutations: [
        {
          type: 'update',
          nodeId: 'node-1',
          set: {
            title: 'Updated',
          },
          remove: ['title'],
        },
      ],
    });

    expect(result.ok).toBe(false);

    if (!result.ok) {
      expect(result.error.message).toContain('title');
    }
  });

  it('accepts an update mutation with independent set and remove properties', () => {
    const result = decodeProtocolMessage({
      protocolVersion: PROTOCOL_VERSION,
      type: 'host-tree-commit',
      commitId: 'commit-1',
      hostRevision: 1,
      mutations: [
        {
          type: 'update',
          nodeId: 'node-1',
          set: {
            title: 'Updated',
          },
          remove: ['className'],
        },
      ],
    });

    expect(result.ok).toBe(true);
  });

  it('rejects a malformed client event message', () => {
    const result = decodeProtocolMessage({
      protocolVersion: PROTOCOL_VERSION,
      type: 'client-event',
      bindingId: 'node-1:click',
      event: {
        type: 'click',
        target: {
          nodeId: 'node-1',
          tagName: 'button',
        },
        currentTarget: {
          nodeId: 'node-1',
          tagName: 'button',
        },
        button: 'left',
      },
    });

    expect(result.ok).toBe(false);
  });
});
