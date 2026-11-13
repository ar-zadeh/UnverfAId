// @vitest-environment happy-dom
// Feature: 00-foundation, Property 17: Shell mount replaces root content
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { mountShell, SHELL_ROOT_ID, SHELL_ROOT_PARTS, SHELL_SIBLINGS } from '../../src/client/shell.js';

const TITLE_TEXT = 'AI Against Humanity';
const TAGS = ['p', 'span', 'div', 'h1', 'section', 'b'] as const;

type TextSpec = { kind: 'text'; text: string };
type ElementSpec = {
  kind: 'element';
  tag: (typeof TAGS)[number];
  id: string | null;
  text: string;
  children: NodeSpec[];
};
type NodeSpec = TextSpec | ElementSpec;

type Scenario = {
  rootClass: string;
  rootDataX: string;
  rootChildren: NodeSpec[];
  before: NodeSpec[];
  after: NodeSpec[];
  headName: string | null;
};

const textValue = fc.oneof(
  fc.string({ unit: 'grapheme' }),
  fc.constant(TITLE_TEXT),
  fc.constant(`  ${TITLE_TEXT}\n`),
);

// Generated ids never equal the root id, so #app stays unique.
const idValue = fc.option(
  fc.string({ unit: 'grapheme', minLength: 1 }).filter((value) => value !== SHELL_ROOT_ID),
  { nil: null },
);

const textArb: fc.Arbitrary<NodeSpec> = fc.record({
  kind: fc.constant('text' as const),
  text: textValue,
});

// Two levels: top-level elements may hold leaves; leaves hold text only.
const leafArb: fc.Arbitrary<NodeSpec> = fc.oneof(
  textArb,
  fc.record({
    kind: fc.constant('element' as const),
    tag: fc.constantFrom(...TAGS),
    id: idValue,
    text: textValue,
    children: fc.constant([] as NodeSpec[]),
  }),
);

const nodeArb: fc.Arbitrary<NodeSpec> = fc.oneof(
  textArb,
  fc.record({
    kind: fc.constant('element' as const),
    tag: fc.constantFrom(...TAGS),
    id: idValue,
    text: textValue,
    children: fc.array(leafArb, { maxLength: 3 }),
  }),
);

const scenarioArb: fc.Arbitrary<Scenario> = fc.record({
  rootClass: fc.string({ unit: 'grapheme' }),
  rootDataX: fc.string({ unit: 'grapheme' }),
  rootChildren: fc.array(nodeArb, { maxLength: 8 }),
  before: fc.array(nodeArb, { maxLength: 4 }),
  after: fc.array(nodeArb, { maxLength: 4 }),
  headName: fc.option(fc.string({ unit: 'grapheme' }), { nil: null }),
});

function buildNode(doc: Document, spec: NodeSpec): Node {
  if (spec.kind === 'text') {
    return doc.createTextNode(spec.text);
  }
  const element = doc.createElement(spec.tag);
  if (spec.id !== null) {
    element.setAttribute('id', spec.id);
  }
  if (spec.text.length > 0) {
    element.append(doc.createTextNode(spec.text));
  }
  for (const child of spec.children) {
    element.append(buildNode(doc, child));
  }
  return element;
}

/** Builds a fresh document: head node, siblings before/after #app, and the root with children. */
function buildDocument(scenario: Scenario): { doc: Document; root: HTMLElement } {
  const doc = document.implementation.createHTMLDocument('');
  if (scenario.headName !== null) {
    const meta = doc.createElement('meta');
    meta.setAttribute('name', scenario.headName);
    doc.head.append(meta);
  }

  const root = doc.createElement('div');
  root.setAttribute('id', SHELL_ROOT_ID);
  root.setAttribute('class', scenario.rootClass);
  root.setAttribute('data-x', scenario.rootDataX);
  for (const child of scenario.rootChildren) {
    root.append(buildNode(doc, child));
  }

  doc.body.append(...scenario.before.map((spec) => buildNode(doc, spec)));
  doc.body.append(root);
  doc.body.append(...scenario.after.map((spec) => buildNode(doc, spec)));
  return { doc, root };
}

/** Serializes a body child so later comparison catches any content change. */
function snapshotNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return `text:${node.nodeValue ?? ''}`;
  }
  if (node.nodeType === Node.ELEMENT_NODE) {
    return `element:${(node as Element).outerHTML}`;
  }
  return `other:${node.nodeName}`;
}

function checkMountReplacesRoot(scenario: Scenario): void {
  const { doc, root } = buildDocument(scenario);

  const bodyBefore = Array.from(doc.body.childNodes);
  const outsideBefore = bodyBefore
    .filter((node) => node !== root)
    .map((node) => ({ node, snapshot: snapshotNode(node) }));
  const headBefore = doc.head.innerHTML;
  const rootChildrenBefore = Array.from(root.childNodes);
  const rootAttributesBefore = Array.from(root.attributes).map((attr) => [attr.name, attr.value]);

  const returned = mountShell(doc);

  // Same root object, still the only #app.
  expect(returned).toBe(root);
  expect(doc.getElementById(SHELL_ROOT_ID)).toBe(root);

  // Root content: exactly the app's screens and overlays, in order, and nothing else.
  expect(Array.from(root.childNodes).map((node) => (node as Element).id)).toEqual([...SHELL_ROOT_PARTS]);
  expect(root.querySelectorAll('#landing h1')).toHaveLength(1);
  expect(root.textContent).not.toContain('stray');

  // Replaced children are detached from the root.
  for (const node of rootChildrenBefore) {
    expect(node.parentNode).toBeNull();
  }

  // Root attributes are kept; the root additionally starts hidden and inert until approval.
  const attributesAfter = Array.from(root.attributes).map((attr) => [attr.name, attr.value]);
  expect(attributesAfter.filter(([name]) => name !== 'hidden' && name !== 'inert')).toEqual(rootAttributesBefore);
  expect(root.hidden).toBe(true);
  expect(root.hasAttribute('inert')).toBe(true);

  // Body: the original nodes in the same order with the same content, plus the account strip,
  // gate, and review page inserted immediately before the root.
  const bodyAfter = Array.from(doc.body.childNodes);
  expect(bodyAfter.length).toBe(bodyBefore.length + SHELL_SIBLINGS.length);
  const rootIndex = bodyAfter.indexOf(root);
  const inserted = bodyAfter.slice(rootIndex - SHELL_SIBLINGS.length, rootIndex) as Element[];
  expect(inserted.map((element) => element.id || element.className)).toEqual([...SHELL_SIBLINGS]);
  expect(bodyAfter.filter((node) => !inserted.includes(node as Element))).toEqual(bodyBefore);
  for (const { node, snapshot } of outsideBefore) {
    expect(snapshotNode(node)).toBe(snapshot);
  }

  // Head is unchanged.
  expect(doc.head.innerHTML).toBe(headBefore);
}

describe('Property 17: Shell mount replaces root content', () => {
  it('FND-SHELL-02: for any generated root children and siblings, mountShell builds the app in the root and changes nothing else', () => {
    fc.assert(fc.property(scenarioArb, (scenario) => checkMountReplacesRoot(scenario)), {
      numRuns: 100,
      seed: 20240617,
    });
  });

  it('FND-SHELL-02: an empty root gets the app and siblings are kept', () => {
    checkMountReplacesRoot({
      rootClass: 'c',
      rootDataX: 'd',
      rootChildren: [],
      before: [{ kind: 'text', text: 'before' }],
      after: [{ kind: 'element', tag: 'p', id: 'side', text: 'after', children: [] }],
      headName: 'description',
    });
  });

  it('FND-SHELL-02: a root holding only a text node is replaced', () => {
    checkMountReplacesRoot({
      rootClass: '',
      rootDataX: '',
      rootChildren: [{ kind: 'text', text: 'loading' }],
      before: [],
      after: [],
      headName: null,
    });
  });

  it('FND-SHELL-02: an existing h1 with the title text plus a stray text node is replaced, not reused', () => {
    checkMountReplacesRoot({
      rootClass: 'shell',
      rootDataX: '1',
      rootChildren: [
        {
          kind: 'element',
          tag: 'h1',
          id: null,
          text: TITLE_TEXT,
          children: [],
        },
        { kind: 'text', text: 'stray' },
      ],
      before: [{ kind: 'element', tag: 'h1', id: null, text: TITLE_TEXT, children: [] }],
      after: [{ kind: 'text', text: 'tail' }],
      headName: 'viewport',
    });
  });

  it('FND-SHELL-02: nested elements inside the root are removed', () => {
    checkMountReplacesRoot({
      rootClass: 'x',
      rootDataX: 'y',
      rootChildren: [
        {
          kind: 'element',
          tag: 'section',
          id: 'panel',
          text: 'intro',
          children: [
            { kind: 'element', tag: 'b', id: null, text: 'bold', children: [] },
            { kind: 'text', text: 'tail' },
          ],
        },
        { kind: 'element', tag: 'div', id: 'nested', text: '', children: [] },
      ],
      before: [{ kind: 'element', tag: 'span', id: 'app-sibling', text: 'left', children: [] }],
      after: [{ kind: 'element', tag: 'div', id: null, text: 'right', children: [] }],
      headName: null,
    });
  });
});
