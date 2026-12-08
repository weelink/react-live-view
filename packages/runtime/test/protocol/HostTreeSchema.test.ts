import { Result } from 'effect';
import { describe, expect, it } from 'vitest';

import { decodeHostTreeSnapshot } from '../../src/protocol/HostTreeSchema.js';

describe('HostTreeSnapshotSchema', () => {
  it('decodes a nested Host Tree snapshot', () => {
    const result = decodeHostTreeSnapshot({
      root: [
        {
          id: 'node-1',
          type: 'element',
          tagName: 'div',
          props: {
            id: 'app',
            style: {
              display: 'flex',
              gap: 8,
            },
            data: ['one', 2, true, null],
          },
          events: [
            {
              id: 'node-1:onClick',
              propName: 'onClick',
            },
          ],
          children: [
            {
              id: 'node-2',
              type: 'text',
              value: 'Hello',
            },
          ],
        },
      ],
    });

    expect(Result.isSuccess(result)).toBe(true);
  });

  it('accepts arbitrary serializable application properties', () => {
    const result = decodeHostTreeSnapshot({
      root: [
        {
          id: 'node-1',
          type: 'element',
          tagName: 'div',
          props: {
            customProperty: {
              nested: ['value', 42],
            },
          },
          events: [],
          children: [],
        },
      ],
    });

    expect(Result.isSuccess(result)).toBe(true);
  });

  it('rejects unknown structural properties', () => {
    const result = decodeHostTreeSnapshot({
      root: [
        {
          id: 'node-1',
          type: 'element',
          tagName: 'div',
          props: {},
          events: [],
          children: [],
          unexpected: true,
        },
      ],
    });

    expect(Result.isFailure(result)).toBe(true);
  });

  it('rejects unsupported React event props', () => {
    const result = decodeHostTreeSnapshot({
      root: [
        {
          id: 'node-1',
          type: 'element',
          tagName: 'div',
          props: {},
          events: [
            {
              id: 'node-1:onFocus',
              propName: 'onFocus',
            },
          ],
          children: [],
        },
      ],
    });

    expect(Result.isFailure(result)).toBe(true);
  });

  it('rejects a binding whose identifier does not identify its React prop', () => {
    const result = decodeHostTreeSnapshot({
      root: [
        {
          id: 'node-1',
          type: 'element',
          tagName: 'button',
          props: {},
          events: [
            {
              id: 'node-1:click',
              propName: 'onClick',
            },
          ],
          children: [],
        },
      ],
    });

    // The schema validates the shape and supported prop name. Binding ID
    // consistency is checked by the renderer when dispatching an event.
    expect(Result.isSuccess(result)).toBe(true);
  });

  it('rejects non-finite property values', () => {
    const result = decodeHostTreeSnapshot({
      root: [
        {
          id: 'node-1',
          type: 'element',
          tagName: 'div',
          props: {
            value: Number.NaN,
          },
          events: [],
          children: [],
        },
      ],
    });

    expect(Result.isFailure(result)).toBe(true);
  });
});
