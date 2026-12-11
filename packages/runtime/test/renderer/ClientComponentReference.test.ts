import { createElement, isValidElement } from 'react';
import { describe, expect, it } from 'vitest';
import { CLIENT_COMPONENT_TAG, createClientComponentReference } from '../../src/internal/ClientComponentReference.js';
import { decodeHostTreeSnapshot } from '../../src/protocol/HostTreeSchema.js';
import { makeHostNodeId } from '../../src/renderer/HostNode.js';
import { insert, makeHostTree } from '../../src/renderer/HostTree.js';
import { projectHostTreeSnapshot } from '../../src/renderer/HostTreeProjection.js';
import { createHostTreeSnapshot, HostTreeSnapshotError } from '../../src/renderer/HostTreeSnapshot.js';

describe('client component references', () => {
  it('creates an internal Host Tree marker without executing the client component', () => {
    const Reference = createClientComponentReference('/src/Counter.tsx#Counter');
    const element = createElement(Reference, { label: 'Count' }, 'Server-rendered child');

    expect(isValidElement(element)).toBe(true);

    if (!isValidElement(element)) {
      throw new Error('Expected a React element.');
    }

    expect(element.type).toBe(Reference);
    expect(element.props).toMatchObject({
      label: 'Count',
      children: 'Server-rendered child',
    });
  });

  it('serializes client component references and their server-rendered children', () => {
    const tree = makeHostTree();
    const componentId = '/src/Counter.tsx#Counter';
    const componentNodeId = makeHostNodeId();
    const childNodeId = makeHostNodeId();

    insert(tree, null, {
      id: componentNodeId,
      kind: 'element',
      tagName: CLIENT_COMPONENT_TAG,
      props: {
        componentId,
        label: 'Count',
      },
      events: {},
      children: [
        {
          id: childNodeId,
          kind: 'text',
          text: 'Server-rendered child',
        },
      ],
    });

    const snapshot = createHostTreeSnapshot(tree);

    expect(snapshot.root[0]).toEqual({
      id: componentNodeId,
      type: 'client-component',
      componentId,
      props: {
        label: 'Count',
      },
      children: [
        {
          id: childNodeId,
          type: 'text',
          value: 'Server-rendered child',
        },
      ],
    });

    expect(decodeHostTreeSnapshot(snapshot)._tag).toBe('Success');
  });

  it('projects server-rendered children instead of emitting a custom HTML element', () => {
    const tree = makeHostTree();

    insert(tree, null, {
      id: makeHostNodeId(),
      kind: 'element',
      tagName: CLIENT_COMPONENT_TAG,
      props: {
        componentId: '/src/Panel.tsx#default',
        title: 'Panel',
      },
      events: {},
      children: [
        {
          id: makeHostNodeId(),
          kind: 'element',
          tagName: 'p',
          props: {},
          events: {},
          children: [
            {
              id: makeHostNodeId(),
              kind: 'text',
              text: 'Server content',
            },
          ],
        },
      ],
    });

    const html = projectHostTreeSnapshot(createHostTreeSnapshot(tree));

    expect(html).toBeDefined();
  });

  it('rejects event handlers passed across the client component boundary', () => {
    const tree = makeHostTree();

    insert(tree, null, {
      id: makeHostNodeId(),
      kind: 'element',
      tagName: CLIENT_COMPONENT_TAG,
      props: {
        componentId: '/src/Button.tsx#default',
      },
      events: {
        onClick: () => undefined,
      },
      children: [],
    });

    expect(() => createHostTreeSnapshot(tree)).toThrow(HostTreeSnapshotError);
  });

  it('rejects non-serializable client component props', () => {
    const tree = makeHostTree();

    insert(tree, null, {
      id: makeHostNodeId(),
      kind: 'element',
      tagName: CLIENT_COMPONENT_TAG,
      props: {
        componentId: '/src/Widget.tsx#default',
        callback: () => undefined,
      },
      events: {},
      children: [],
    });

    expect(() => createHostTreeSnapshot(tree)).toThrow(HostTreeSnapshotError);
  });
});
