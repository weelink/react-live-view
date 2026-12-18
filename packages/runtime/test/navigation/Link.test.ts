import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Link } from '../../src/navigation/Link.js';

describe('Link', () => {
  it('renders a native anchor marked for Session navigation', () => {
    const markup = renderToStaticMarkup(
      createElement(Link, { to: '/inbox?unread=1', className: 'nav-link' }, 'Inbox')
    );

    expect(markup).toBe('<a class="nav-link" href="/inbox?unread=1" data-rlv-link="">Inbox</a>');
  });

  it('rejects cross-origin and relative targets', () => {
    expect(() => Link({ to: 'https://example.com', children: 'External' })).toThrow(TypeError);
    expect(() => Link({ to: '//example.com', children: 'External' })).toThrow(TypeError);
    expect(() => Link({ to: 'inbox', children: 'Relative' })).toThrow(TypeError);
  });
});
