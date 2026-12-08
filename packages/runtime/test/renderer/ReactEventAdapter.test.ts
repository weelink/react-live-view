import { describe, expect, it } from 'vitest';

import { getNativeEventType } from '../../src/renderer/ReactEventAdapter.js';

describe('getNativeEventType', () => {
  it.each([
    ['onClick', 'button', {}, 'click'],
    ['onInput', 'input', {}, 'input'],
    ['onSubmit', 'form', {}, 'submit'],
    ['onKeyDown', 'input', {}, 'keydown'],
    ['onKeyUp', 'input', {}, 'keyup'],
    ['onChange', 'input', { type: 'text' }, 'input'],
    ['onChange', 'textarea', {}, 'input'],
    ['onChange', 'input', { type: 'checkbox' }, 'click'],
    ['onChange', 'input', { type: 'radio' }, 'click'],
    ['onChange', 'select', {}, 'change'],
    ['onChange', 'input', { type: 'file' }, 'change'],
  ] as const)('maps %s on %s to %s', (propName, tagName, props, expected) => {
    expect(getNativeEventType(tagName, props, propName)).toBe(expected);
  });

  it('returns undefined for unsupported React event props', () => {
    expect(getNativeEventType('button', {}, 'onFocus')).toBeUndefined();
  });
});
