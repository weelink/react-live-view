// @vitest-environment jsdom

import { act, createElement } from 'react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { HostTreeStore } from '../../src/client/HostTreeStore.js';
import { HostTreeView } from '../../src/client/HostTreeView.js';
import { renderDocument } from '../../src/document/DocumentRenderer.js';
import type { HostTreeSnapshot } from '../../src/protocol/HostTreeSchema.js';
import type { HostTreeCommitMessage } from '../../src/protocol/MessageSchema.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const initialSnapshot: HostTreeSnapshot = {
  root: [
    {
      id: 'html-1',
      type: 'element',
      tagName: 'html',
      props: { lang: 'en' },
      events: [],
      children: [
        {
          id: 'head-1',
          type: 'element',
          tagName: 'head',
          props: {},
          events: [],
          children: [
            {
              id: 'title-1',
              type: 'element',
              tagName: 'title',
              props: {},
              events: [],
              children: [{ id: 'title-text-1', type: 'text', value: 'Test document' }],
            },
            { id: 'head-space-1', type: 'text', value: '\n  ' },
            {
              id: 'stylesheet-1',
              type: 'element',
              tagName: 'link',
              props: { rel: 'stylesheet', href: '/src/styles.css', precedence: 'default' },
              events: [],
              children: [],
            },
            { id: 'head-space-2', type: 'text', value: '\n  ' },
          ],
        },
        {
          id: 'body-1',
          type: 'element',
          tagName: 'body',
          props: {},
          events: [],
          children: [
            {
              id: 'main-1',
              type: 'element',
              tagName: 'main',
              props: { id: 'main', title: 'Initial title' },
              events: [],
              children: [{ id: 'text-1', type: 'text', value: 'Initial content' }],
            },
          ],
        },
      ],
    },
  ],
};

const makeCommit = (hostRevision: number, mutations: HostTreeCommitMessage['mutations']): HostTreeCommitMessage => ({
  protocolVersion: 1,
  type: 'host-tree-commit',
  commitId: `commit-${hostRevision}`,
  hostRevision,
  mutations,
});

describe('HostTreeView', () => {
  it('hydrates the document and reconciles subsequent Host Tree updates through React DOM', async () => {
    const store = new HostTreeStore(initialSnapshot);
    const html = renderDocument(initialSnapshot, 'session-1');

    const parsedDocument = new DOMParser().parseFromString(html, 'text/html');
    document.documentElement.replaceWith(document.importNode(parsedDocument.documentElement, true));

    const bootstrapScript = document.getElementById('rlv-bootstrap');
    expect(bootstrapScript).not.toBeNull();

    const bootstrapScriptContent = bootstrapScript?.textContent ?? '';
    const mainBeforeHydration = document.querySelector('main');
    const stylesheetBeforeHydration = document.querySelector('head link[rel="stylesheet"]');
    const textBeforeHydration = mainBeforeHydration?.firstChild;

    expect(mainBeforeHydration).not.toBeNull();

    let root: Root | undefined;

    await act(async () => {
      root = hydrateRoot(
        document,
        createElement(HostTreeView, {
          store,
          serverSnapshot: initialSnapshot,
          bootstrapScriptContent,
          onEvent: () => undefined,
        })
      );
    });

    expect(document.querySelector('main')).toBe(mainBeforeHydration);
    expect(document.querySelector('head link[rel="stylesheet"]')).toBe(stylesheetBeforeHydration);
    expect(document.getElementById('rlv-bootstrap')).toBe(bootstrapScript);

    await act(async () => {
      store.applyCommit(
        makeCommit(1, [
          {
            type: 'update',
            nodeId: 'main-1',
            set: { title: 'Updated title' },
            remove: [],
          },
          {
            type: 'update-text',
            nodeId: 'text-1',
            value: 'Updated content',
          },
        ])
      );
    });

    const mainAfterUpdate = document.querySelector('main');

    expect(mainAfterUpdate).toBe(mainBeforeHydration);
    expect(mainAfterUpdate?.firstChild).toBe(textBeforeHydration);
    expect(mainAfterUpdate?.textContent).toBe('Updated content');
    expect(mainAfterUpdate?.getAttribute('title')).toBe('Updated title');

    // The bootstrap script is framework-owned and remains unchanged.
    expect(document.getElementById('rlv-bootstrap')).toBe(bootstrapScript);
    expect(bootstrapScript?.textContent).toBe(bootstrapScriptContent);

    await act(async () => {
      root?.unmount();
    });
  });
});
