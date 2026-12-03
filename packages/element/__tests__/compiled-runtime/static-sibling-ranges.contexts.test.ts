/**
 * M07b static-sibling ranges — restricted DOM contexts.
 *
 * Restricted table/select/template/non-HTML contexts and null namespaceURI parents write nothing.
 *
 * Split from `static-sibling-ranges.test.ts` (1598 lines) by the Alpha18 size
 * pass; the test bodies are verbatim (M07b contract fixtures for a declared
 * directory of static sibling ranges — DOM API fixtures, not SSR output, not
 * a packed-consumer run, and not TSX-18/TSX-30). See
 * `static-sibling-ranges-testlib.ts` for the shared Node DOM shim.
 */
import { beforeEach, expect, test } from 'vitest';
import { RuntimeErrorCode } from '@openelement/protocol/errors';
import { LifetimeScope } from '../../src/internal/compiled/lifetime-scope.ts';
import { runtimeProbe } from '../../src/internal/compiled/runtime/observability.ts';
import {
  claimStaticSiblingRange,
  openStaticSiblingDirectory,
} from '../../src/internal/compiled/runtime/static-sibling-ranges.ts';
import {
  HTML_NAMESPACE,
  LogDocument,
  LogElement,
  LogNode,
  asParent,
  buildRange,
  capture,
  paragraph,
} from './static-sibling-ranges-testlib.ts';

beforeEach(() => {
  runtimeProbe.reset();
});

test('restricted table, select, template, and non-HTML contexts write nothing', () => {
  const htmlNamespace = 'http://www.w3.org/1999/xhtml';
  const svgNamespace = 'http://www.w3.org/2000/svg';
  const mathNamespace = 'http://www.w3.org/1998/Math/MathML';
  const restrictedParents = [
    'table',
    'TABLE',
    'caption',
    'colgroup',
    'col',
    'thead',
    'tbody',
    'tfoot',
    'tr',
    'td',
    'th',
    'TD',
    'select',
    'optgroup',
    'option',
    'OPTION',
    'template',
    'Template',
    'svg',
    'math',
    'Math',
  ];

  function expectQuiet(
    doc: LogDocument,
    parent: LogElement,
    mark: number,
    held: readonly LogNode[],
  ): void {
    expect(doc.log.writesSince(mark)).toEqual([]);
    const probe = runtimeProbe.snapshot();
    expect(probe.owners).toBe(0);
    expect(probe.regions).toBe(0);
    expect(probe.rangeCleanups).toBe(0);
    expect(probe.subscriptions).toBe(0);
    expect(probe.projections).toBe(0);
    expect(parent.childNodes).toHaveLength(held.length);
    for (let index = 0; index < held.length; index += 1) {
      expect(parent.childNodes[index]).toBe(held[index]);
    }
  }

  for (const localName of restrictedParents) {
    runtimeProbe.reset();
    const doc = new LogDocument();
    const parent = doc.element(localName);
    buildRange(doc, parent, 0, 'same');
    const held = [...parent.childNodes];
    const mark = doc.log.events.length;
    const error = capture(() =>
      openStaticSiblingDirectory(asParent(parent), [paragraph('same')], `fixtures/${localName}`),
    );
    expect(error.code, localName).toBe(RuntimeErrorCode.STATIC_RANGE_MISMATCH);
    expect(error.message, localName).toContain('parent:');
    expect(error.message, localName).toContain(localName);
    expect(error.code, localName).not.toBe(RuntimeErrorCode.LEAF_CLAIM_UNAVAILABLE);
    expectQuiet(doc, parent, mark, held);
  }

  for (const localName of [
    'tbody',
    'tr',
    'td',
    'TD',
    'option',
    'TABLE',
    'template',
    'svg',
    'math',
  ]) {
    runtimeProbe.reset();
    const doc = new LogDocument();
    const parent = doc.element('div');
    const start = doc.comment('oe:r:0');
    const bad = doc.element(localName);
    const end = doc.comment('oe:/r:0');
    parent.appendChild(start);
    parent.appendChild(bad);
    parent.appendChild(end);
    const held = [...parent.childNodes];
    const mark = doc.log.events.length;
    const error = capture(() =>
      openStaticSiblingDirectory(asParent(parent), [paragraph('same')], `fixtures/in-${localName}`),
    );
    expect(error.message, localName).toContain('unsupported element');
    expect(error.message, localName).toContain(localName);
    expectQuiet(doc, parent, mark, held);
  }

  runtimeProbe.reset();
  const nested = new LogDocument();
  const nestedParent = nested.element('div');
  const nestedStart = nested.comment('oe:r:0');
  const paragraphHost = nested.element('p');
  paragraphHost.appendChild(nested.element('td'));
  paragraphHost.appendChild(nested.element('option'));
  const nestedEnd = nested.comment('oe:/r:0');
  nestedParent.appendChild(nestedStart);
  nestedParent.appendChild(paragraphHost);
  nestedParent.appendChild(nestedEnd);
  const nestedHeld = [...nestedParent.childNodes];
  const nestedMark = nested.log.events.length;
  const nestedError = capture(() =>
    openStaticSiblingDirectory(asParent(nestedParent), [paragraph('same')]),
  );
  expect(nestedError.message).toContain('unsupported element');
  expect(nestedError.message).toContain('td');
  expectQuiet(nested, nestedParent, nestedMark, nestedHeld);

  for (const ancestorName of ['TABLE', 'select', 'template']) {
    runtimeProbe.reset();
    const doc = new LogDocument();
    const ancestor = doc.element(ancestorName);
    const parent = doc.element('div');
    ancestor.appendChild(parent);
    buildRange(doc, parent, 0, 'same');
    const held = [...parent.childNodes];
    const mark = doc.log.events.length;
    const error = capture(() => openStaticSiblingDirectory(asParent(parent), [paragraph('same')]));
    expect(error.message, ancestorName).toContain('directory is inside');
    expect(error.message, ancestorName).toContain(ancestorName);
    expectQuiet(doc, parent, mark, held);
  }

  for (const namespace of [svgNamespace, mathNamespace]) {
    runtimeProbe.reset();
    const doc = new LogDocument();
    const parent = doc.element('div', namespace);
    buildRange(doc, parent, 0, 'same');
    const held = [...parent.childNodes];
    const mark = doc.log.events.length;
    const error = capture(() => openStaticSiblingDirectory(asParent(parent), [paragraph('same')]));
    expect(error.message, namespace).toContain('non-HTML namespace');
    expect(error.message, namespace).toContain(namespace);
    expectQuiet(doc, parent, mark, held);

    runtimeProbe.reset();
    const inner = new LogDocument();
    const host = inner.element('div');
    const foreign = inner.element('div', namespace);
    host.appendChild(inner.comment('oe:r:0'));
    host.appendChild(foreign);
    host.appendChild(inner.comment('oe:/r:0'));
    const innerHeld = [...host.childNodes];
    const innerMark = inner.log.events.length;
    const innerError = capture(() =>
      openStaticSiblingDirectory(asParent(host), [paragraph('same')]),
    );
    expect(innerError.message, namespace).toContain('non-HTML namespace');
    expectQuiet(inner, host, innerMark, innerHeld);
  }

  runtimeProbe.reset();
  const foreignAncestor = new LogDocument();
  const svgHost = foreignAncestor.element('g', svgNamespace);
  const htmlChild = foreignAncestor.element('div', htmlNamespace);
  svgHost.appendChild(htmlChild);
  buildRange(foreignAncestor, htmlChild, 0, 'same');
  const ancestorMark = foreignAncestor.log.events.length;
  const ancestorHeld = [...htmlChild.childNodes];
  const ancestorError = capture(() =>
    openStaticSiblingDirectory(asParent(htmlChild), [paragraph('same')]),
  );
  expect(ancestorError.message).toContain('directory is inside');
  expect(ancestorError.message).toContain(svgNamespace);
  expectQuiet(foreignAncestor, htmlChild, ancestorMark, ancestorHeld);

  runtimeProbe.reset();
  const admitted = new LogDocument();
  const admittedParent = admitted.element('div', htmlNamespace);
  buildRange(admitted, admittedParent, 0, 'same');
  const admittedDirectory = openStaticSiblingDirectory(asParent(admittedParent), [
    paragraph('same'),
  ]);
  const admittedClaim = claimStaticSiblingRange(
    admittedDirectory,
    0,
    new LifetimeScope(),
    () => undefined,
  );
  expect(admittedClaim.interior[0]).toBe(admittedParent.childNodes[1]);
  expect(runtimeProbe.snapshot().owners).toBe(1);
});

test('null namespaceURI is refused on the parent, ancestors, and in-range elements', () => {
  function expectQuiet(
    doc: LogDocument,
    parent: LogElement,
    mark: number,
    held: readonly LogNode[],
  ): void {
    expect(doc.log.writesSince(mark)).toEqual([]);
    const probe = runtimeProbe.snapshot();
    expect(probe.owners).toBe(0);
    expect(probe.regions).toBe(0);
    expect(probe.rangeCleanups).toBe(0);
    expect(probe.subscriptions).toBe(0);
    expect(probe.projections).toBe(0);
    expect(parent.childNodes).toHaveLength(held.length);
    for (let index = 0; index < held.length; index += 1) {
      expect(parent.childNodes[index]).toBe(held[index]);
    }
  }

  runtimeProbe.reset();
  const parentDoc = new LogDocument();
  const nullParent = parentDoc.element('div', null);
  buildRange(parentDoc, nullParent, 0, 'same');
  const parentHeld = [...nullParent.childNodes];
  const parentMark = parentDoc.log.events.length;
  const parentError = capture(() =>
    openStaticSiblingDirectory(asParent(nullParent), [paragraph('same')], 'fixtures/null-parent'),
  );
  expect(parentError.code).toBe(RuntimeErrorCode.STATIC_RANGE_MISMATCH);
  expect(parentError.code).not.toBe(RuntimeErrorCode.LEAF_CLAIM_UNAVAILABLE);
  expect(parentError.message).toContain('non-HTML namespace');
  expect(parentError.message).toContain('null');
  expect(parentError.message).not.toContain('static-seed');
  expect(nullParent.namespaceURI).toBeNull();
  expectQuiet(parentDoc, nullParent, parentMark, parentHeld);

  runtimeProbe.reset();
  const ancestorDoc = new LogDocument();
  const nullAncestor = ancestorDoc.element('section', null);
  const htmlParent = ancestorDoc.element('div');
  nullAncestor.appendChild(htmlParent);
  buildRange(ancestorDoc, htmlParent, 0, 'same');
  const ancestorHeld = [...htmlParent.childNodes];
  const ancestorMark = ancestorDoc.log.events.length;
  const ancestorError = capture(() =>
    openStaticSiblingDirectory(asParent(htmlParent), [paragraph('same')], 'fixtures/null-ancestor'),
  );
  expect(ancestorError.message).toContain('directory is inside');
  expect(ancestorError.message).toContain('non-HTML namespace');
  expect(ancestorError.message).toContain('null');
  expect(htmlParent.namespaceURI).toBe(HTML_NAMESPACE);
  expectQuiet(ancestorDoc, htmlParent, ancestorMark, ancestorHeld);

  runtimeProbe.reset();
  const rangeDoc = new LogDocument();
  const rangeParent = rangeDoc.element('div');
  const start = rangeDoc.comment('oe:r:0');
  const nullParagraph = rangeDoc.element('p', null);
  nullParagraph.appendChild(rangeDoc.text('same'));
  const end = rangeDoc.comment('oe:/r:0');
  rangeParent.appendChild(start);
  rangeParent.appendChild(nullParagraph);
  rangeParent.appendChild(end);
  const rangeHeld = [...rangeParent.childNodes];
  const rangeMark = rangeDoc.log.events.length;
  const rangeError = capture(() =>
    openStaticSiblingDirectory(
      asParent(rangeParent),
      [paragraph('same')],
      'fixtures/null-interior',
    ),
  );
  expect(rangeError.message).toContain('unsupported element');
  expect(rangeError.message).toContain('non-HTML namespace');
  expect(rangeError.message).toContain('null');
  expect(rangeError.message).not.toContain('static-seed');
  expectQuiet(rangeDoc, rangeParent, rangeMark, rangeHeld);

  runtimeProbe.reset();
  const nestedDoc = new LogDocument();
  const nestedParent = nestedDoc.element('div');
  const nestedStart = nestedDoc.comment('oe:r:0');
  const admittedParagraph = nestedDoc.element('p');
  admittedParagraph.appendChild(nestedDoc.element('span', null));
  const nestedEnd = nestedDoc.comment('oe:/r:0');
  nestedParent.appendChild(nestedStart);
  nestedParent.appendChild(admittedParagraph);
  nestedParent.appendChild(nestedEnd);
  const nestedHeld = [...nestedParent.childNodes];
  const nestedMark = nestedDoc.log.events.length;
  const nestedError = capture(() =>
    openStaticSiblingDirectory(
      asParent(nestedParent),
      [paragraph('same')],
      'fixtures/null-descendant',
    ),
  );
  expect(nestedError.message).toContain('non-HTML namespace');
  expect(nestedError.message).toContain('null');
  expect(nestedError.message).toContain('span');
  expectQuiet(nestedDoc, nestedParent, nestedMark, nestedHeld);
});
