import { Result } from 'effect';
import { describe, expect, it } from 'vitest';

import { decodeRemoteEvent } from '../../src/protocol/RemoteEventSchema.js';

const target = {
  nodeId: 'node-1',
  tagName: 'button',
};

describe('RemoteEventSchema', () => {
  it('decodes a click event', () => {
    const result = decodeRemoteEvent({
      type: 'click',
      target,
      currentTarget: target,
      button: 0,
      buttons: 1,
      clientX: 120,
      clientY: 45,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });

    expect(Result.isSuccess(result)).toBe(true);
  });

  it('decodes an input event with a null data value', () => {
    const result = decodeRemoteEvent({
      type: 'input',
      target: {
        nodeId: 'input-1',
        tagName: 'input',
        type: 'text',
        value: 'hello',
      },
      currentTarget: {
        nodeId: 'input-1',
        tagName: 'input',
        type: 'text',
        value: 'hello',
      },
      data: null,
      inputType: 'deleteContentBackward',
      isComposing: false,
    });

    expect(Result.isSuccess(result)).toBe(true);
  });

  it('decodes a submit event with no submitter', () => {
    const result = decodeRemoteEvent({
      type: 'submit',
      target: {
        nodeId: 'form-1',
        tagName: 'form',
      },
      currentTarget: {
        nodeId: 'form-1',
        tagName: 'form',
      },
      submitter: null,
    });

    expect(Result.isSuccess(result)).toBe(true);
  });

  it('rejects unsupported event types', () => {
    const result = decodeRemoteEvent({
      type: 'focus',
      target,
      currentTarget: target,
    });

    expect(Result.isFailure(result)).toBe(true);
  });

  it('rejects unknown event properties', () => {
    const result = decodeRemoteEvent({
      type: 'change',
      target,
      currentTarget: target,
      unexpected: true,
    });

    expect(Result.isFailure(result)).toBe(true);
  });

  it('rejects non-serializable target properties', () => {
    const result = decodeRemoteEvent({
      type: 'change',
      target: {
        ...target,
        value: 123,
      },
      currentTarget: target,
    });

    expect(Result.isFailure(result)).toBe(true);
  });
});
