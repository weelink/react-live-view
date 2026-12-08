import { describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION } from '../../src/protocol/MessageSchema.js';
import { decodeProtocolMessageJson, encodeProtocolMessageJson } from '../../src/protocol/ProtocolCodec.js';

describe('ProtocolCodec', () => {
  it('decodes valid JSON protocol messages', () => {
    const result = decodeProtocolMessageJson(
      JSON.stringify({
        protocolVersion: PROTOCOL_VERSION,
        type: 'request-host-tree-snapshot',
      })
    );

    expect(result).toEqual({
      ok: true,
      value: {
        protocolVersion: PROTOCOL_VERSION,
        type: 'request-host-tree-snapshot',
      },
    });
  });

  it('rejects malformed JSON', () => {
    const result = decodeProtocolMessageJson('{invalid json');

    expect(result.ok).toBe(false);

    if (!result.ok) {
      expect(result.error.message).toBe('Invalid protocol JSON.');
    }
  });

  it('rejects valid JSON that does not match the protocol', () => {
    const result = decodeProtocolMessageJson(
      JSON.stringify({
        protocolVersion: PROTOCOL_VERSION,
        type: 'unknown-message',
      })
    );

    expect(result.ok).toBe(false);
  });

  it('rejects non-object JSON values', () => {
    expect(decodeProtocolMessageJson('null').ok).toBe(false);
    expect(decodeProtocolMessageJson('42').ok).toBe(false);
    expect(decodeProtocolMessageJson('"message"').ok).toBe(false);
  });

  it('encodes a valid protocol message', () => {
    const result = encodeProtocolMessageJson({
      protocolVersion: PROTOCOL_VERSION,
      type: 'request-host-tree-snapshot',
    });

    expect(result).toEqual({
      ok: true,
      value: JSON.stringify({
        protocolVersion: PROTOCOL_VERSION,
        type: 'request-host-tree-snapshot',
      }),
    });
  });

  it('rejects invalid runtime values passed through a type assertion', () => {
    const invalidMessage = {
      protocolVersion: PROTOCOL_VERSION,
      type: 'unknown-message',
    } as never;

    const result = encodeProtocolMessageJson(invalidMessage);

    expect(result.ok).toBe(false);
  });

  it('preserves nested Host Tree data during encoding and decoding', () => {
    const message = {
      protocolVersion: PROTOCOL_VERSION,
      type: 'host-tree-snapshot',
      hostRevision: 3,
      snapshot: {
        root: [
          {
            id: 'node-1',
            type: 'element',
            tagName: 'div',
            props: {
              title: 'Hello',
              data: {
                nested: ['one', 2, true],
              },
            },
            events: [],
            children: [
              {
                id: 'node-2',
                type: 'text',
                value: 'World',
              },
            ],
          },
        ],
      },
    } as const;

    const encoded = encodeProtocolMessageJson(message);

    expect(encoded.ok).toBe(true);

    if (!encoded.ok) {
      return;
    }

    const decoded = decodeProtocolMessageJson(encoded.value);

    expect(decoded).toEqual({
      ok: true,
      value: message,
    });
  });
});
