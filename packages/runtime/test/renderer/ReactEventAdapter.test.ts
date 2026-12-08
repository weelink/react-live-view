import { describe, expect, it } from 'vitest';

import { isSupportedReactEventProp } from '../../src/renderer/ReactEventAdapter.js';

describe('isSupportedReactEventProp', () => {
  it.each(['onClick', 'onInput', 'onChange', 'onSubmit', 'onKeyDown', 'onKeyUp'])('supports %s', (propName) => {
    expect(isSupportedReactEventProp(propName)).toBe(true);
  });

  it.each(['onFocus', 'onBlur', 'onMouseEnter', 'onClickCapture', 'onChangeCapture'])(
    'does not support %s',
    (propName) => {
      expect(isSupportedReactEventProp(propName)).toBe(false);
    }
  );
});
