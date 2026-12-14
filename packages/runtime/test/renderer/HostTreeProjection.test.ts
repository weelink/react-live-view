import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { makeHostNodeId } from '../../src/renderer/HostNode.js';
import { insert, makeHostTree } from '../../src/renderer/HostTree.js';
import { projectHostTreeSnapshot } from '../../src/renderer/HostTreeProjection.js';
import { createHostTreeSnapshot } from '../../src/renderer/HostTreeSnapshot.js';

describe('projectHostTreeSnapshot', () => {
  it('projects host elements and text into React elements', () => {
    const tree = makeHostTree();
    const rootId = makeHostNodeId();
    const textId = makeHostNodeId();

    insert(tree, null, {
      id: rootId,
      kind: 'element',
      tagName: 'main',
      props: {
        id: 'content',
        className: 'page',
      },
      events: {},
      children: [
        {
          id: textId,
          kind: 'text',
          text: 'Hello world',
        },
      ],
    });

    const snapshot = createHostTreeSnapshot(tree);
    const element = projectHostTreeSnapshot(snapshot);
    const html = renderToStaticMarkup(element);

    expect(html).toBe('<main id="content" class="page">Hello world</main>');
  });

  it('projects a complete HTML document', () => {
    const tree = makeHostTree();

    const htmlId = makeHostNodeId();
    const headId = makeHostNodeId();
    const titleId = makeHostNodeId();
    const titleTextId = makeHostNodeId();
    const bodyId = makeHostNodeId();
    const mainId = makeHostNodeId();
    const mainTextId = makeHostNodeId();

    insert(tree, null, {
      id: htmlId,
      kind: 'element',
      tagName: 'html',
      props: {
        lang: 'en',
      },
      events: {},
      children: [
        {
          id: headId,
          kind: 'element',
          tagName: 'head',
          props: {},
          events: {},
          children: [
            {
              id: titleId,
              kind: 'element',
              tagName: 'title',
              props: {},
              events: {},
              children: [
                {
                  id: titleTextId,
                  kind: 'text',
                  text: 'Example',
                },
              ],
            },
          ],
        },
        {
          id: bodyId,
          kind: 'element',
          tagName: 'body',
          props: {},
          events: {},
          children: [
            {
              id: mainId,
              kind: 'element',
              tagName: 'main',
              props: {
                id: 'app',
              },
              events: {},
              children: [
                {
                  id: mainTextId,
                  kind: 'text',
                  text: 'Welcome',
                },
              ],
            },
          ],
        },
      ],
    });

    const snapshot = createHostTreeSnapshot(tree);
    const html = renderToStaticMarkup(projectHostTreeSnapshot(snapshot));

    expect(html).toBe(
      '<html lang="en"><head><title>Example</title></head><body><main id="app">Welcome</main></body></html>'
    );
  });

  it('does not render event handlers as HTML attributes', () => {
    const tree = makeHostTree();

    insert(tree, null, {
      id: makeHostNodeId(),
      kind: 'element',
      tagName: 'button',
      props: {
        type: 'button',
        title: 'Click me',
      },
      events: {
        onClick: () => undefined,
      },
      children: [
        {
          id: makeHostNodeId(),
          kind: 'text',
          text: 'Click',
        },
      ],
    });

    const snapshot = createHostTreeSnapshot(tree);
    const html = renderToStaticMarkup(projectHostTreeSnapshot(snapshot));

    expect(html).toBe('<button type="button" title="Click me">Click</button>');
    expect(html).not.toContain('onClick');
    expect(html).not.toContain('onclick');
  });

  it('escapes text and attribute values through React DOM Server', () => {
    const tree = makeHostTree();

    insert(tree, null, {
      id: makeHostNodeId(),
      kind: 'element',
      tagName: 'div',
      props: {
        title: '"quoted" & <tag>',
      },
      events: {},
      children: [
        {
          id: makeHostNodeId(),
          kind: 'text',
          text: '<script>alert("x")</script>',
        },
      ],
    });

    const html = renderToStaticMarkup(projectHostTreeSnapshot(createHostTreeSnapshot(tree)));

    expect(html).toContain('title="&quot;quoted&quot; &amp; &lt;tag&gt;"');
    expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
  });

  it('keeps server-rendered children visible during the initial client component projection', () => {
    const tree = makeHostTree();

    insert(tree, null, {
      id: makeHostNodeId(),
      kind: 'element',
      tagName: 'rlv-client-component',
      props: {
        componentId: '/src/Counter.tsx#Counter',
        label: 'Count',
      },
      events: {},
      children: [
        {
          id: makeHostNodeId(),
          kind: 'element',
          tagName: 'strong',
          props: {},
          events: {},
          children: [
            {
              id: makeHostNodeId(),
              kind: 'text',
              text: 'Server-rendered child',
            },
          ],
        },
      ],
    });

    const html = renderToStaticMarkup(projectHostTreeSnapshot(createHostTreeSnapshot(tree)));

    expect(html).toBe('<strong>Server-rendered child</strong>');
  });
});
