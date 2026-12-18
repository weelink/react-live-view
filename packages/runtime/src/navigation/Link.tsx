import { createElement, type AnchorHTMLAttributes, type ReactNode } from 'react';

/** Props for a server-rendered React Live View navigation link. */
export interface LinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  /** An absolute same-origin pathname, optionally including a query string. */
  readonly to: string;
  readonly children?: ReactNode;
}

/**
 * Renders an anchor that the browser runtime enhances with same-Session navigation.
 *
 * The result remains a normal link, so it works without JavaScript and keeps
 * native anchor semantics for modified clicks, downloads, and new windows.
 */
export const Link = ({ to, children, ...props }: LinkProps) => {
  if (!to.startsWith('/') || to.startsWith('//')) {
    throw new TypeError('A React Live View Link target must be an absolute same-origin path.');
  }

  return createElement(
    'a',
    {
      ...props,
      href: to,
      'data-rlv-link': '',
    },
    children
  );
};
