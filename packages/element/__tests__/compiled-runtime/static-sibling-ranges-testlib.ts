/**
 * Shared Node DOM shim and fixture helpers for the M07b static-sibling-range
 * suites.
 *
 * Extracted from `static-sibling-ranges.test.ts` (1598 lines) by the Alpha18
 * size pass so each scenario area keeps its own suite file. The shim is this
 * suite's Node DOM stand-in: 非浏览器资格 — it is not the M07-2 chromium
 * clean-path and it does not fill TSX-18 or TSX-30.
 */
/**
 * M07b contract fixtures for a declared directory of static sibling ranges.
 *
 * These are DOM API fixtures. They are not SSR output, not a packed-consumer
 * run, and not TSX-18/TSX-30. Mount does not emit the markers. Static ranges
 * have zero subscriptions; that is not a dynamic-subscription account.
 */

import { OpenElementError } from '@openelement/protocol/errors';
import {
  openStaticSiblingDirectory,
  type DeclaredStaticNode,
  type StaticSiblingDirectory,
} from '../../src/internal/compiled/runtime/static-sibling-ranges.ts';

export class OperationLog {
  readonly events: string[] = [];

  read(kind: string): void {
    this.events.push(`read:${kind}`);
  }

  write(kind: string): void {
    this.events.push(`write:${kind}`);
  }

  writesSince(mark: number): string[] {
    return this.events.slice(mark).filter((event) => event.startsWith('write:'));
  }
}

export class LogNode {
  parentNode: LogElement | null = null;
  readonly childNodes: LogNode[] = [];

  constructor(
    readonly log: OperationLog,
    readonly nodeType: number,
  ) {}

  appendChild(node: LogNode): LogNode {
    this.log.write('insert');
    node.parentNode?.removeChild(node);
    node.parentNode = this as unknown as LogElement;
    this.childNodes.push(node);
    return node;
  }

  removeChild(node: LogNode): LogNode {
    const index = this.childNodes.indexOf(node);
    if (index < 0) throw new Error('removeChild node is not a child');
    this.log.write('remove');
    this.childNodes.splice(index, 1);
    node.parentNode = null;
    return node;
  }

  /** Sibling order read: the claim's live sibling-chain check walks it. */
  get nextSibling(): LogNode | null {
    const parent = this.parentNode;
    if (!parent) return null;
    const index = parent.childNodes.indexOf(this);
    return index < 0 ? null : (parent.childNodes[index + 1] ?? null);
  }

  item(index: number): LogNode | null {
    return this.childNodes[index] ?? null;
  }
}

export class LogText extends LogNode {
  #value: string;

  constructor(log: OperationLog, value: string) {
    super(log, 3);
    this.#value = value;
  }

  get nodeValue(): string {
    this.log.read('nodeValue');
    return this.#value;
  }

  set nodeValue(value: string) {
    this.log.write('nodeValue');
    this.#value = value;
  }
}

export class LogComment extends LogNode {
  #value: string;

  constructor(log: OperationLog, value: string) {
    super(log, 8);
    this.#value = value;
  }

  get nodeValue(): string {
    this.log.read('nodeValue');
    return this.#value;
  }

  set nodeValue(value: string) {
    this.log.write('nodeValue');
    this.#value = value;
  }
}

export class LogAttributes {
  readonly entries: { name: string; value: string }[] = [];

  constructor(private readonly log: OperationLog) {}

  get length(): number {
    return this.entries.length;
  }

  item(index: number): { name: string; value: string } | null {
    this.log.read('attribute');
    return this.entries[index] ?? null;
  }

  set(name: string, value: string): void {
    this.log.write('attribute');
    const found = this.entries.find((entry) => entry.name === name);
    if (found) found.value = value;
    else this.entries.push({ name, value });
  }
}

export const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';

export class LogElement extends LogNode {
  readonly attributes: LogAttributes;
  #nodeValue: string | null = null;

  constructor(
    log: OperationLog,
    readonly localName: string,
    readonly namespaceURI: string | null = HTML_NAMESPACE,
  ) {
    super(log, 1);
    this.attributes = new LogAttributes(log);
  }

  get nodeValue(): string | null {
    this.log.read('nodeValue');
    return this.#nodeValue;
  }

  set nodeValue(value: string | null) {
    this.log.write('nodeValue');
    this.#nodeValue = value;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }
}

export class LogDocument {
  readonly log = new OperationLog();

  element(localName: string, namespaceURI: string | null = HTML_NAMESPACE): LogElement {
    return new LogElement(this.log, localName, namespaceURI);
  }

  text(value: string): LogText {
    return new LogText(this.log, value);
  }

  comment(value: string): LogComment {
    return new LogComment(this.log, value);
  }
}

export function asNode(node: LogNode): Node {
  return node as unknown as Node;
}

export function asParent(node: LogElement): Node {
  const parent = node as unknown as Node & {
    childNodes: LogNode[] & { item(index: number): LogNode | null };
  };
  parent.childNodes.item = (index: number) => node.childNodes[index] ?? null;
  return parent;
}

export function capture(run: () => unknown): OpenElementError {
  try {
    run();
  } catch (error) {
    if (error instanceof OpenElementError) return error;
    throw error;
  }
  throw new Error('expected a coded failure');
}

export function paragraph(text: string): DeclaredStaticNode[] {
  return [
    {
      kind: 'element',
      localName: 'p',
      attributes: [],
      children: [{ kind: 'text', nodeValue: text }],
    },
  ];
}

export function buildRange(
  doc: LogDocument,
  parent: LogElement,
  ordinal: number | string,
  text: string,
): { start: LogComment; end: LogComment; element: LogElement; text: LogText } {
  const start = doc.comment(`oe:r:${ordinal}`);
  const element = doc.element('p');
  const textNode = doc.text(text);
  element.appendChild(textNode);
  const end = doc.comment(`oe:/r:${ordinal}`);
  parent.appendChild(start);
  parent.appendChild(element);
  parent.appendChild(end);
  return { start, end, element, text: textNode };
}

export function openPair(
  doc = new LogDocument(),
  texts = ['same', 'same'],
): {
  doc: LogDocument;
  parent: LogElement;
  ranges: ReturnType<typeof buildRange>[];
  directory: StaticSiblingDirectory;
} {
  const parent = doc.element('div');
  const ranges = texts.map((text, ordinal) => buildRange(doc, parent, ordinal, text));
  const directory = openStaticSiblingDirectory(
    asParent(parent),
    texts.map((text) => paragraph(text)),
    'fixtures/Ranges.tsx',
  );
  return { doc, parent, ranges, directory };
}
