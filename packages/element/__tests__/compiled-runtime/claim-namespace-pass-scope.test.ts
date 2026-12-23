/**
 * S1-08 guard — the active claim-pass HTML-namespace memo is a SYNC scope,
 * not a global cache: nested claim passes share it, and the outermost pass's
 * exit clears it. The design is registered (accepted-documented) because the
 * memo is only observable inside one synchronous claim pass: `project()` opens
 * the pass before the claim body and closes it in `finally`, so a throwing
 * claim ends the pass too. Threading a token through the emitted claim ABI
 * would add a parameter to every generated claim call for no observable
 * behavior change.
 *
 * These rows pin the scope contract at the claim-invariants boundary:
 *   - nested passes share the memo (a verified ancestor is not re-walked);
 *   - the outermost exit clears it, so a LATER pass re-validates instead of
 *     trusting a stale ancestor chain;
 *   - a claim body that throws still ends the pass (the recipe owner's
 *     `finally`), leaving no active scope behind;
 *   - an active pass never outlives its claim: outside a pass every assertion
 *     walks the live chain uncached.
 */
import { expect, test } from 'vitest';
import {
  assertElementInHtmlNamespace,
  beginClaimNamespacePass,
  endClaimNamespacePass,
} from '../../src/internal/compiled/runtime/claim-invariants.ts';
import {
  isClaimNamespacePassActive,
  isVerifiedHtmlElement,
} from '../../src/internal/compiled/runtime/claim-pass.ts';
import { claimRecipe, createRecipe } from '../../src/internal/compiled/runtime/recipe.ts';
import { LifetimeScope } from '../../src/internal/compiled/lifetime-scope.ts';

const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

interface FakeNode {
  nodeType: number;
  localName?: string;
  namespaceURI?: string | null;
  parentNode: FakeNode | null;
}

function element(options: { localName?: string; namespaceURI?: string | null } = {}): FakeNode {
  return {
    nodeType: 1,
    localName: options.localName ?? 'p',
    namespaceURI: options.namespaceURI === undefined ? HTML_NAMESPACE : options.namespaceURI,
    parentNode: null,
  };
}

function withParent(child: FakeNode, parent: FakeNode): FakeNode {
  child.parentNode = parent;
  return child;
}

function asElement(node: FakeNode): Element {
  return node as unknown as Element;
}

test('nested passes share the memo and the outermost exit clears it', () => {
  let rootParentReads = 0;
  const root = element({ localName: 'section' });
  Object.defineProperty(root, 'parentNode', {
    configurable: true,
    get() {
      rootParentReads += 1;
      return null;
    },
  });
  const container = withParent(element({ localName: 'ul' }), root);
  const firstChild = withParent(element({ localName: 'li' }), container);
  const secondChild = withParent(element({ localName: 'li' }), container);

  beginClaimNamespacePass();
  try {
    assertElementInHtmlNamespace(asElement(root), '/0');
    expect(rootParentReads).toBe(1);
    expect(isVerifiedHtmlElement(asElement(root))).toBe(true);
    beginClaimNamespacePass();
    try {
      assertElementInHtmlNamespace(asElement(container), '/0/0');
      assertElementInHtmlNamespace(asElement(firstChild), '/0/0/0');
    } finally {
      endClaimNamespacePass();
    }
    // The outer pass is still active: the sibling shares the cached container.
    assertElementInHtmlNamespace(asElement(secondChild), '/0/0/1');
    expect(rootParentReads, 'nested passes share ONE memo').toBe(1);
  } finally {
    endClaimNamespacePass();
  }
  expect(isClaimNamespacePassActive(), 'the outermost exit closes the scope').toBe(false);
  expect(isVerifiedHtmlElement(asElement(root)), 'exit clears the memo').toBe(false);
  expect(isVerifiedHtmlElement(asElement(container))).toBe(false);
  expect(isVerifiedHtmlElement(asElement(secondChild))).toBe(false);

  const svgRoot = element({ localName: 'svg', namespaceURI: SVG_NAMESPACE });
  Object.defineProperty(root, 'parentNode', { configurable: true, value: svgRoot });
  expect(() =>
    assertElementInHtmlNamespace(asElement(secondChild), '/0/0/1', {
      file: '/proj/src/App.tsx',
      line: 7,
      column: 3,
    }),
  ).toThrow(
    'OEIR_LEAF_CLAIM_MISMATCH: non-HTML namespace at /0/0/1 (non-HTML namespace "http://www.w3.org/2000/svg" on "svg") (authored /proj/src/App.tsx:7:3)',
  );
});

test('a later pass re-validates a mutated ancestor chain instead of trusting a stale memo', () => {
  const root = element({ localName: 'section' });
  const child = withParent(element({ localName: 'span' }), root);
  beginClaimNamespacePass();
  try {
    assertElementInHtmlNamespace(asElement(child), '/0');
  } finally {
    endClaimNamespacePass();
  }

  root.namespaceURI = SVG_NAMESPACE;
  beginClaimNamespacePass();
  try {
    expect(() => assertElementInHtmlNamespace(asElement(child), '/0')).toThrow(
      /non-HTML namespace at \/0/,
    );
  } finally {
    endClaimNamespacePass();
  }
});

test('a throwing claim body still ends the recipe-owned pass', () => {
  const owner = new LifetimeScope();
  const parent = element({ localName: 'div' });
  const htmlRoot = element({ localName: 'section' });
  const claimable = withParent(element({ localName: 'p' }), htmlRoot);
  const recipe = createRecipe({
    definitionOwner: owner,
    mount: () => {
      throw new Error('the claim guard never mounts');
    },
    claim: (scope) => {
      assertElementInHtmlNamespace(asElement(claimable), '/0');
      scope.add(() => undefined);
      throw new Error('claim body failed');
    },
    createProps: () => ({}),
  });
  expect(() => claimRecipe(owner, recipe, asElement(parent) as Node)).toThrow('claim body failed');
  expect(isClaimNamespacePassActive(), 'the recipe owner closes the pass in finally').toBe(false);
  expect(isVerifiedHtmlElement(asElement(claimable))).toBe(false);

  // And the next pass is fully uncached: the mutated chain is re-walked.
  htmlRoot.namespaceURI = SVG_NAMESPACE;
  beginClaimNamespacePass();
  try {
    expect(() => assertElementInHtmlNamespace(asElement(claimable), '/0')).toThrow(
      /non-HTML namespace/,
    );
  } finally {
    endClaimNamespacePass();
    owner.dispose(false);
  }
});

test('assertions outside a pass walk the live chain uncached', () => {
  const svgRoot = element({ localName: 'svg', namespaceURI: SVG_NAMESPACE });
  const child = withParent(element({ localName: 'p' }), svgRoot);
  expect(() => assertElementInHtmlNamespace(asElement(child), '/0')).toThrow(/non-HTML namespace/);
  expect(isClaimNamespacePassActive()).toBe(false);
});

test('a failed walk leaves the entire unverified path out of the active memo', () => {
  const foreign = element({ localName: 'svg', namespaceURI: SVG_NAMESPACE });
  const middle = withParent(element(), foreign);
  const leaf = withParent(element(), middle);
  beginClaimNamespacePass();
  try {
    expect(() => assertElementInHtmlNamespace(asElement(leaf), '/')).toThrow(/non-HTML namespace/);
    expect(isVerifiedHtmlElement(asElement(leaf))).toBe(false);
    expect(isVerifiedHtmlElement(asElement(middle))).toBe(false);
    expect(() => assertElementInHtmlNamespace(asElement(middle), '/')).toThrow(
      /non-HTML namespace/,
    );
  } finally {
    endClaimNamespacePass();
  }
});
