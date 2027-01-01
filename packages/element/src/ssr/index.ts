import { OpenElementError } from '@openelement/protocol/errors';
import {
  ACTIVATE_ATTR,
  MEDIA_ATTR,
  PROP_SEED_ATTR,
  SSR_LIGHT_ATTR,
  type HydrateStrategy,
  type RootMode,
} from '@openelement/protocol/island';
import {
  VOID_TAGS,
  URL_SINK_ATTRIBUTES,
  escapeAttr,
  escapeAttrValue,
  escapeHtml,
  formatMarkedStyleLinkTag,
  isSafeAttributeName,
  isUnsafeUrlValue,
} from '@openelement/protocol/security';
import { isTrustedHtml, trustedHtml, unwrapTrustedHtml, type TrustedHtml } from '../security.ts';

export { escapeAttr, escapeAttrValue, escapeHtml, isTrustedHtml, trustedHtml, unwrapTrustedHtml };
export type { TrustedHtml };

/** Synchronous server-rendered markup chunk. */
export type SsrChunk = string;

/** Any value the streaming server renderer can resolve. */
export type SsrNode =
  | SsrChunk
  | TrustedHtml
  | number
  | bigint
  | boolean
  | null
  | undefined
  | readonly SsrNode[]
  | Promise<SsrNode>
  | AsyncIterable<SsrNode>;

/** Options for SSR of one island host. */
export interface SsrIslandHostOptions {
  tag: string;
  root?: RootMode;
  mode?: 'open' | 'closed';
  hydrate?: HydrateStrategy;
  media?: string;
  props?: Record<string, unknown>;
  attrs?: Record<string, unknown>;
  attributes?: Record<string, unknown>;
  children?: SsrNode;
  shadow?: SsrNode;
  shadowHtml?: SsrNode;
  template?: SsrNode;
  content?: SsrNode;
  light?: SsrNode;
  slotted?: SsrNode;
  slotChildren?: SsrNode;
  styles?: readonly string[];
  shadowDelegatesFocus?: boolean;
  shadowClonable?: boolean;
  shadowSerializable?: boolean;
}

/** Descriptor for one document script tag. */
export interface DocumentScript {
  src?: string;
  type?: string;
  defer?: boolean;
  async?: boolean;
  inline?: string;
  code?: string;
}

/** Options for `wrapInDocument()` and `documentStreamParts()`. */
export interface DocumentWrapOptions {
  lang?: string;
  title?: string;
  head?: string | TrustedHtml;
  stylesheets?: readonly string[];
  scripts?: readonly (string | DocumentScript)[];
  speculationRules?: unknown;
  body?: SsrNode;
  bodyAttrs?: Record<string, unknown>;
}

function safeTag(tag: string): boolean {
  if (tag.length === 0) return false;
  const first = tag.charCodeAt(0);
  if (first < 97 || first > 122) return false;
  for (let i = 1; i < tag.length; i++) {
    const code = tag.charCodeAt(i);
    if (!((code >= 97 && code <= 122) || (code >= 48 && code <= 57) || code === 45)) {
      return false;
    }
  }
  return true;
}

function isThenable(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

/** Serialize one attribute with URL, ARIA and boolean rules. */
export function renderAttr(name: string, value: unknown): string {
  if (!isSafeAttributeName(name)) {
    throw new OpenElementError('OE_UNSAFE_ATTR_NAME', `Unsafe attribute name: ${name}`);
  }
  const lower = name.toLowerCase();
  if (lower.startsWith('aria-')) {
    if (value == null) return '';
    if (typeof value === 'boolean') return ` ${name}="${value ? 'true' : 'false'}"`;
    return ` ${name}="${escapeAttr(String(value))}"`;
  }
  if (value == null || value === false) return '';
  if (value === true) return ` ${name}=""`;
  const text = String(value);
  if (URL_SINK_ATTRIBUTES.has(lower) && isUnsafeUrlValue(text)) {
    throw new OpenElementError('OE_UNSAFE_URL_SINK', `Unsafe URL in ${name}`);
  }
  return ` ${name}="${escapeAttr(text)}"`;
}

/** Escape one text value; branded TrustedHtml passes through raw. */
export function __t(value: unknown): string {
  if (value == null || typeof value === 'boolean') return '';
  if (isTrustedHtml(value)) return unwrapTrustedHtml(value);
  if (typeof value === 'string') return escapeHtml(value);
  if (typeof value === 'number' || typeof value === 'bigint') return String(value);
  if (isThenable(value)) {
    throw new OpenElementError('OE_SSR_TEXT_THENABLE', 'Async text is not supported in __t()');
  }
  return escapeHtml(String(value));
}

function renderChildren(children: readonly unknown[], out: string[]): void {
  for (const child of children) {
    if (child == null || typeof child === 'boolean') continue;
    if (typeof child === 'string') {
      out.push(child);
    } else if (typeof child === 'number' || typeof child === 'bigint') {
      out.push(String(child));
    } else if (isTrustedHtml(child)) {
      out.push(unwrapTrustedHtml(child));
    } else if (Array.isArray(child)) {
      renderChildren(child, out);
    } else if (isThenable(child)) {
      throw new OpenElementError('OE_SSR_TEXT_THENABLE', 'Async child is not supported in __h()');
    } else {
      out.push(escapeHtml(String(child)));
    }
  }
}

/** Construct one element's server markup. */
export function __h(
  tag: string,
  attrs: Record<string, unknown> | null,
  ...children: unknown[]
): SsrChunk {
  if (!safeTag(tag)) {
    throw new OpenElementError('OE_UNSAFE_TAG_NAME', `Unsafe tag name: ${tag}`);
  }
  let open = `<${tag}`;
  let trustedContent: string | undefined;
  if (attrs) {
    for (const name of Object.keys(attrs)) {
      const value = attrs[name];
      if (name === 'innerHTML') {
        if (value == null) continue;
        if (!isTrustedHtml(value)) {
          throw new OpenElementError('OE_UNSAFE_HTML', 'innerHTML requires trustedHtml()');
        }
        trustedContent = unwrapTrustedHtml(value);
        continue;
      }
      open += renderAttr(name, value);
    }
  }
  if (VOID_TAGS.has(tag)) return `${open}>`;
  let content = trustedContent;
  if (content === undefined) {
    const parts: string[] = [];
    renderChildren(children, parts);
    content = parts.join('');
  }
  return `${open}>${content}</${tag}>`;
}

function serializeSync(node: unknown): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string') return node;
  if (typeof node === 'number' || typeof node === 'bigint') return String(node);
  if (isTrustedHtml(node)) return unwrapTrustedHtml(node);
  if (Array.isArray(node)) {
    let out = '';
    for (const child of node) out += serializeSync(child);
    return out;
  }
  if (isThenable(node)) {
    throw new OpenElementError('OE_SSR_ASYNC_CHILD', 'Use renderToStream() for async children');
  }
  return escapeHtml(String(node));
}

/** Render a Light DOM or Shadow DSD island host. */
export function renderIslandHost(opts: SsrIslandHostOptions): SsrChunk {
  if (!safeTag(opts.tag)) {
    throw new OpenElementError('OE_UNSAFE_TAG_NAME', `Unsafe tag name: ${opts.tag}`);
  }
  const root: RootMode =
    opts.root ?? (opts.mode === 'closed' ? 'closed' : opts.mode === 'open' ? 'shadow' : 'light');
  let open = `<${opts.tag} ${SSR_LIGHT_ATTR}=""`;
  open += ` ${ACTIVATE_ATTR}="${escapeAttr(opts.hydrate ?? 'load')}"`;
  if (opts.media !== undefined) open += ` ${MEDIA_ATTR}="${escapeAttr(opts.media)}"`;
  if (opts.props !== undefined) {
    let json = '{}';
    try {
      const value = JSON.stringify(opts.props);
      if (typeof value === 'string') json = value;
    } catch {
      json = '{}';
    }
    open += ` ${PROP_SEED_ATTR}="${escapeAttr(json)}"`;
  }
  const attrs = opts.attrs ?? opts.attributes ?? {};
  for (const name of Object.keys(attrs)) {
    if (
      name === SSR_LIGHT_ATTR ||
      name === ACTIVATE_ATTR ||
      name === PROP_SEED_ATTR ||
      name === MEDIA_ATTR
    ) {
      continue;
    }
    open += renderAttr(name, attrs[name]);
  }
  open += '>';
  if (root === 'light') {
    return `${open}${serializeSync(opts.children ?? opts.content ?? '')}</${opts.tag}>`;
  }
  const mode = root === 'closed' ? 'closed' : 'open';
  let template = `<template shadowrootmode="${mode}"`;
  if (opts.shadowDelegatesFocus) template += ' shadowrootdelegatesfocus=""';
  if (opts.shadowClonable) template += ' shadowrootclonable=""';
  if (opts.shadowSerializable) template += ' shadowrootserializable=""';
  template += '>';
  for (const href of opts.styles ?? []) template += formatMarkedStyleLinkTag(href);
  const explicitTemplate = opts.shadow ?? opts.shadowHtml ?? opts.template ?? opts.content;
  const explicitLight = opts.light ?? opts.slotted ?? opts.slotChildren;
  let shadowContent: SsrNode;
  let lightContent: SsrNode;
  if (explicitTemplate !== undefined) {
    shadowContent = explicitTemplate;
    lightContent =
      explicitLight ?? (opts.content === explicitTemplate ? opts.children : opts.children) ?? '';
  } else if (explicitLight !== undefined) {
    shadowContent = opts.children ?? '';
    lightContent = explicitLight;
  } else {
    shadowContent = opts.children ?? '';
    lightContent = '';
  }
  return `${open}${template}${serializeSync(shadowContent)}</template>${serializeSync(lightContent)}</${opts.tag}>`;
}

async function resolveNode(node: unknown, emit: (chunk: string) => void): Promise<void> {
  if (node == null || typeof node === 'boolean') return;
  if (typeof node === 'string') {
    if (node.length > 0) emit(node);
    return;
  }
  if (typeof node === 'number' || typeof node === 'bigint') {
    emit(String(node));
    return;
  }
  if (isTrustedHtml(node)) {
    const raw = unwrapTrustedHtml(node);
    if (raw.length > 0) emit(raw);
    return;
  }
  if (Array.isArray(node)) {
    for (const child of node) await resolveNode(child, emit);
    return;
  }
  if (isThenable(node)) {
    await resolveNode(await (node as PromiseLike<unknown>), emit);
    return;
  }
  const asyncIterator = (node as { [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator];
  if (typeof asyncIterator === 'function') {
    for await (const child of node as AsyncIterable<unknown>) {
      await resolveNode(child, emit);
    }
    return;
  }
  emit(escapeHtml(String(node)));
}

/** Stream server-rendered chunks as UTF-8 bytes, resolving async nodes in order. */
export function renderToStream(node: SsrNode): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller): void {
      void (async (): Promise<void> => {
        try {
          await resolveNode(node, (chunk) => {
            controller.enqueue(encoder.encode(chunk));
          });
          controller.close();
        } catch (error) {
          controller.error(error);
        }
      })();
    },
  });
}

/** Collect a streaming server-render tree into one HTML string. */
export async function renderToString(node: SsrNode): Promise<string> {
  let output = '';
  await resolveNode(node, (chunk) => {
    output += chunk;
  });
  return output;
}

function renderScript(entry: string | DocumentScript): string {
  if (typeof entry === 'string') {
    if (entry.startsWith('<script')) return entry;
    return renderScript({ src: entry });
  }
  let attrs = '';
  if (entry.src !== undefined) {
    if (isUnsafeUrlValue(entry.src)) {
      throw new OpenElementError('OE_UNSAFE_URL_SINK', 'Unsafe script URL');
    }
    attrs += ` src="${escapeAttr(entry.src)}"`;
  }
  if (entry.type !== undefined) attrs += ` type="${escapeAttr(entry.type)}"`;
  else if (entry.src !== undefined) attrs += ' type="module"';
  if (entry.defer) attrs += ' defer';
  if (entry.async) attrs += ' async';
  const inline = entry.inline ?? entry.code;
  if (inline !== undefined) return `<script${attrs}>${inline}</script>`;
  return `<script${attrs}></script>`;
}

/** Build the prefix/suffix parts that wrap a streamed body. */
export function documentStreamParts(opts: DocumentWrapOptions): {
  head: string;
  tail: string;
} {
  const lang = opts.lang ?? 'en';
  let head = `<!doctype html><html lang="${escapeAttr(lang)}"><head><meta charset="utf-8">`;
  if (opts.title !== undefined) head += `<title>${escapeHtml(opts.title)}</title>`;
  if (opts.head !== undefined) {
    head += typeof opts.head === 'string' ? opts.head : unwrapTrustedHtml(opts.head);
  }
  for (const href of opts.stylesheets ?? []) {
    if (isUnsafeUrlValue(href)) {
      throw new OpenElementError('OE_UNSAFE_URL_SINK', 'Unsafe stylesheet URL');
    }
    head += `<link rel="stylesheet" href="${escapeAttr(href)}">`;
  }
  for (const script of opts.scripts ?? []) head += renderScript(script);
  if (opts.speculationRules !== undefined) {
    const json =
      typeof opts.speculationRules === 'string'
        ? opts.speculationRules
        : JSON.stringify(opts.speculationRules);
    head += `<script type="speculationrules">${json.split('<').join('\\u003c')}</script>`;
  }
  head += '</head><body';
  if (opts.bodyAttrs) {
    for (const name of Object.keys(opts.bodyAttrs)) {
      head += renderAttr(name, opts.bodyAttrs[name]);
    }
  }
  head += '>';
  return { head, tail: '</body></html>' };
}

/** Wrap rendered body markup in a complete HTML document. */
export function wrapInDocument(opts: DocumentWrapOptions): string {
  const parts = documentStreamParts(opts);
  return `${parts.head}${serializeSync(opts.body ?? '')}${parts.tail}`;
}
