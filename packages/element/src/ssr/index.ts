import { OpenElementError } from '@openelement/protocol/errors';
import {
  ACTIVATE_ATTR,
  MEDIA_ATTR,
  PROP_SEED_ATTR,
  SSR_LIGHT_ATTR,
  camelToKebab,
  type HydrateStrategy,
  type RootMode,
} from '@openelement/protocol/island';
import {
  BLOCKED_HTTP_EQUIV,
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

/** Legacy descriptor accepted by the body-first `wrapInDocument(body, options)` form. */
export interface DocumentBodyScript {
  readonly src?: string;
  readonly type?: string;
  readonly code?: string;
  readonly inline?: string;
  readonly defer?: boolean;
  readonly islandTags?: readonly string[];
}

/** Body-first document options consumed by Oros and other server renderers. */
export interface DocumentBodyWrapOptions {
  readonly title?: string;
  readonly lang?: string;
  readonly meta?: {
    readonly description?: string;
    readonly tags?: readonly Readonly<Record<string, string | number | boolean>>[];
  };
  readonly links?: readonly {
    readonly rel: string;
    readonly href: string;
    readonly hreflang?: string;
  }[];
  readonly headExtras?: string;
  readonly allowHeadExtrasScripts?: boolean;
  readonly scripts?: readonly (string | DocumentBodyScript)[];
  readonly structuredData?: readonly Readonly<Record<string, unknown>>[];
  readonly styleLinks?: readonly string[];
  readonly entryPreloads?: readonly string[];
  readonly dangerouslyHeadFragments?: readonly string[];
  readonly cspNonce?: string;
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

const ENUMERATED_BOOLEAN_ATTRS: ReadonlySet<string> = new Set([
  'spellcheck',
  'draggable',
  'contenteditable',
]);

/** Serialize one attribute with URL, ARIA and boolean rules. */
export function renderAttr(name: string, value: unknown): string {
  if (!isSafeAttributeName(name)) {
    throw new OpenElementError('OE_UNSAFE_ATTR_NAME', `Unsafe attribute name: ${name}`);
  }
  const lower = name.toLowerCase();
  if (lower.startsWith('aria-') || ENUMERATED_BOOLEAN_ATTRS.has(lower)) {
    if (value == null) return '';
    if (typeof value === 'boolean') return ` ${name}="${value ? 'true' : 'false'}"`;
    return ` ${name}="${escapeAttr(String(value))}"`;
  }
  if (lower === 'hidden') {
    if (value == null || value === false) return '';
    if (value === true) return ` ${name}=""`;
    return ` ${name}="${escapeAttr(String(value))}"`;
  }
  if (lower === 'style' && typeof value === 'object' && value !== null && !Array.isArray(value)) {
    let css = '';
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (item == null || item === false || item === '') continue;
      const prop = key.startsWith('--') ? key : camelToKebab(key);
      css += `${prop}: ${String(item)}; `;
    }
    const text = css.trim();
    return text.length > 0 ? ` ${name}="${escapeAttr(text)}"` : '';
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
  const attrs = opts.attrs ?? opts.attributes ?? {};
  const explicitAttrNames = new Set(
    Object.keys(attrs).map((name) => {
      const kebab = camelToKebab(name);
      return kebab;
    }),
  );
  if (opts.props !== undefined) {
    for (const [propName, value] of Object.entries(opts.props)) {
      if (propName === 'children' || propName === 'innerHTML') continue;
      if (value === null || value === undefined || value === false) continue;
      const type = typeof value;
      if (type === 'object' || type === 'function' || type === 'symbol') continue;
      const name = camelToKebab(propName);
      if (!isSafeAttributeName(name) || explicitAttrNames.has(name)) continue;
      const originalName = propName.toLowerCase();
      if (
        originalName === SSR_LIGHT_ATTR ||
        originalName === ACTIVATE_ATTR ||
        originalName === PROP_SEED_ATTR ||
        originalName === MEDIA_ATTR
      ) {
        continue;
      }
      const lowerName = name.toLowerCase();
      if (
        lowerName === SSR_LIGHT_ATTR ||
        lowerName === ACTIVATE_ATTR ||
        lowerName === PROP_SEED_ATTR ||
        lowerName === MEDIA_ATTR
      ) {
        continue;
      }
      open += renderAttr(name, value);
    }
    let json = '{}';
    try {
      const value = JSON.stringify(opts.props);
      if (typeof value === 'string') json = value;
    } catch {
      json = '{}';
    }
    open += ` ${PROP_SEED_ATTR}="${escapeAttr(json)}"`;
  }
  for (const name of Object.keys(attrs)) {
    const lowerName = name.toLowerCase();
    if (
      lowerName === SSR_LIGHT_ATTR ||
      lowerName === ACTIVATE_ATTR ||
      lowerName === PROP_SEED_ATTR ||
      lowerName === MEDIA_ATTR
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
    lightContent = explicitLight ?? opts.children ?? '';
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
  if (inline !== undefined) {
    return `<script${attrs}>${escapeInlineScript(inline)}</script>`;
  }
  return `<script${attrs}></script>`;
}

function escapeInlineScript(code: string): string {
  return code.replace(/<\/script/gi, '<\\/script');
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
export function wrapInDocument(opts: DocumentWrapOptions): string;
export function wrapInDocument(body: SsrNode, options?: DocumentBodyWrapOptions): string;
export function wrapInDocument(
  first: DocumentWrapOptions | SsrNode,
  second?: DocumentBodyWrapOptions,
): string {
  if (typeof first === 'string' || second !== undefined) {
    return wrapBodyDocument(first as SsrNode, second ?? {});
  }
  const opts = first as DocumentWrapOptions;
  const parts = documentStreamParts(opts);
  return `${parts.head}${serializeSync(opts.body ?? '')}${parts.tail}`;
}

const ALLOWED_HEAD_EXTRA_TAGS: ReadonlySet<string> = new Set(['meta', 'link', 'title', 'style']);

function isAsciiWhitespaceCode(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13 || code === 12;
}

function isHeadExtraNameCode(code: number): boolean {
  return (
    (code >= 97 && code <= 122) ||
    (code >= 65 && code <= 90) ||
    (code >= 48 && code <= 57) ||
    code === 45 ||
    code === 58 ||
    code === 95
  );
}

function hasNonWhitespaceControl(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 && code !== 9 && code !== 10 && code !== 13) return true;
    if (code === 0x7f) return true;
  }
  return false;
}

function findTagEnd(input: string, start: number): number {
  let quote = 0;
  for (let i = start; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (quote !== 0) {
      if (code === quote) quote = 0;
      continue;
    }
    if (code === 34 || code === 39) {
      quote = code;
      continue;
    }
    if (code === 62) return i + 1;
  }
  return -1;
}

function matchesTagAt(input: string, index: number, tagLower: string): number {
  // index points at '<'; caller verified a '/' follows.
  const start = index + 2;
  if (start + tagLower.length > input.length) return -1;
  for (let i = 0; i < tagLower.length; i++) {
    const code = input.charCodeAt(start + i) | 32;
    if (code !== tagLower.charCodeAt(i)) return -1;
  }
  const next = input.charCodeAt(start + tagLower.length);
  if (next !== 62 && next !== 47 && !isAsciiWhitespaceCode(next)) return -1;
  return start + tagLower.length;
}

function findClosingElement(
  input: string,
  from: number,
  tagLower: string,
): { start: number; end: number } | null {
  let i = from;
  while (i < input.length) {
    const lt = input.indexOf('<', i);
    if (lt === -1) return null;
    if (input.charCodeAt(lt + 1) === 47) {
      const nameEnd = matchesTagAt(input, lt, tagLower);
      if (nameEnd !== -1) {
        const end = findTagEnd(input, nameEnd);
        if (end !== -1) return { start: lt, end };
      }
    }
    i = lt + 1;
  }
  return null;
}

interface HeadExtraAttr {
  readonly name: string;
  readonly value: string | undefined;
}

function parseHeadExtraAttributes(
  input: string,
  start: number,
): { attrs: HeadExtraAttr[]; end: number } | null {
  const attrs: HeadExtraAttr[] = [];
  let i = start;
  while (i < input.length) {
    while (i < input.length && isAsciiWhitespaceCode(input.charCodeAt(i))) i++;
    if (i >= input.length) return null;
    const code = input.charCodeAt(i);
    if (code === 62) return { attrs, end: i + 1 };
    if (code === 47) {
      i++;
      while (i < input.length && isAsciiWhitespaceCode(input.charCodeAt(i))) i++;
      if (input.charCodeAt(i) === 62) return { attrs, end: i + 1 };
      return null;
    }
    const nameStart = i;
    while (i < input.length) {
      const c = input.charCodeAt(i);
      if (c === 61 || c === 62 || c === 47 || isAsciiWhitespaceCode(c)) break;
      i++;
    }
    if (i === nameStart) return null;
    const name = input.slice(nameStart, i);
    if (!isSafeAttributeName(name)) return null;
    while (i < input.length && isAsciiWhitespaceCode(input.charCodeAt(i))) i++;
    let value: string | undefined;
    if (input.charCodeAt(i) === 61) {
      i++;
      while (i < input.length && isAsciiWhitespaceCode(input.charCodeAt(i))) i++;
      const quote = input.charCodeAt(i);
      if (quote === 34 || quote === 39) {
        i++;
        const end = input.indexOf(String.fromCharCode(quote), i);
        if (end === -1) return null;
        value = input.slice(i, end);
        i = end + 1;
      } else {
        const valueStart = i;
        while (i < input.length) {
          const c = input.charCodeAt(i);
          if (c === 62 || isAsciiWhitespaceCode(c)) break;
          i++;
        }
        if (i === valueStart) return null;
        value = input.slice(valueStart, i);
      }
    }
    attrs.push({ name, value });
  }
  return null;
}

function isSafeHeadExtraAttribute(attr: HeadExtraAttr): boolean {
  const lower = attr.name.toLowerCase();
  if (attr.value === undefined) return true;
  if (hasNonWhitespaceControl(attr.value)) return false;
  if (/(?:^|[\s(])javascript:/i.test(attr.value)) return false;
  const isUrlSink = URL_SINK_ATTRIBUTES.has(lower);
  if (isUrlSink || lower === 'http-equiv') {
    if (attr.value.includes('&')) return false;
    if (isUnsafeUrlValue(attr.value) || /^\s*(?:data|vbscript):/i.test(attr.value)) return false;
  }
  if (lower === 'http-equiv') {
    const normalized = attr.value.trim().toLowerCase();
    if (BLOCKED_HTTP_EQUIV.has(normalized)) return false;
  }
  return true;
}

function serializeHeadExtraTag(tag: string, attrs: readonly HeadExtraAttr[]): string | null {
  for (const attr of attrs) {
    if (!isSafeHeadExtraAttribute(attr)) return null;
  }
  let out = `<${tag}`;
  for (const attr of attrs) {
    out += attr.value === undefined ? ` ${attr.name}` : ` ${attr.name}="${escapeAttr(attr.value)}"`;
  }
  return `${out}>`;
}

function sanitizeBodyHeadExtras(headExtras: string, allowScripts: boolean): string {
  if (!headExtras) return '';
  let out = '';
  let i = 0;
  while (i < headExtras.length) {
    const code = headExtras.charCodeAt(i);
    if (code !== 60) {
      if (isAsciiWhitespaceCode(code)) out += headExtras[i];
      i++;
      continue;
    }
    if (headExtras.startsWith('<!--', i)) {
      const end = headExtras.indexOf('-->', i + 4);
      i = end === -1 ? headExtras.length : end + 3;
      continue;
    }
    const next = headExtras.charCodeAt(i + 1);
    if (next === 33 || next === 63) {
      const end = findTagEnd(headExtras, i + 2);
      i = end === -1 ? headExtras.length : end;
      continue;
    }
    const closing = next === 47;
    let nameIndex = closing ? i + 2 : i + 1;
    const nameStart = nameIndex;
    while (nameIndex < headExtras.length && isHeadExtraNameCode(headExtras.charCodeAt(nameIndex))) {
      nameIndex++;
    }
    if (nameIndex === nameStart) {
      i++;
      continue;
    }
    const tag = headExtras.slice(nameStart, nameIndex).toLowerCase();
    if (!closing && tag === 'script' && allowScripts) {
      const parsed = parseHeadExtraAttributes(headExtras, nameIndex);
      if (!parsed) {
        const end = findTagEnd(headExtras, nameIndex);
        i = end === -1 ? headExtras.length : end;
        continue;
      }
      const hasSrc = parsed.attrs.some(
        (attr) =>
          attr.name.toLowerCase() === 'src' && attr.value !== undefined && attr.value.length > 0,
      );
      const open = hasSrc ? serializeHeadExtraTag('script', parsed.attrs) : null;
      if (open === null) {
        const close = findClosingElement(headExtras, parsed.end, tag);
        i = close ? close.end : headExtras.length;
        continue;
      }
      const close = findClosingElement(headExtras, parsed.end, tag);
      if (!close) {
        i = headExtras.length;
        continue;
      }
      const body = headExtras.slice(parsed.end, close.start);
      if (body.trim().length === 0) out += `${open}</script>`;
      i = close.end;
      continue;
    }
    if (!ALLOWED_HEAD_EXTRA_TAGS.has(tag) || closing) {
      const end = findTagEnd(headExtras, nameIndex);
      if (end === -1) {
        i = headExtras.length;
        continue;
      }
      if (closing) {
        i = end;
        continue;
      }
      const selfClosing = headExtras.charCodeAt(end - 2) === 47;
      if (selfClosing) {
        i = end;
        continue;
      }
      const close = findClosingElement(headExtras, end, tag);
      if (close) {
        i = close.end;
      } else if (tag === 'script' || tag === 'style' || tag === 'iframe' || tag === 'title') {
        i = headExtras.length;
      } else {
        i = end;
      }
      continue;
    }
    if (tag === 'title' || tag === 'style') {
      const attrs = parseHeadExtraAttributes(headExtras, nameIndex);
      if (!attrs) {
        const end = findTagEnd(headExtras, nameIndex);
        i = end === -1 ? headExtras.length : end;
        continue;
      }
      const open = serializeHeadExtraTag(tag, attrs.attrs);
      if (open === null) {
        const close = findClosingElement(headExtras, attrs.end, tag);
        i = close ? close.end : headExtras.length;
        continue;
      }
      const close = findClosingElement(headExtras, attrs.end, tag);
      if (!close) {
        i = headExtras.length;
        continue;
      }
      const body = headExtras.slice(attrs.end, close.start);
      if (tag === 'style') {
        const cssLower = body.toLowerCase();
        if (
          body.includes('<') ||
          cssLower.includes('</style') ||
          cssLower.includes('@import') ||
          cssLower.includes('javascript:') ||
          cssLower.includes('expression(') ||
          cssLower.includes('behavior:') ||
          cssLower.includes('-moz-binding')
        ) {
          i = close.end;
          continue;
        }
        if (body.trim().length > 0) out += `${open}${body}</style>`;
      } else {
        out += `${open}${escapeHtml(body)}</title>`;
      }
      i = close.end;
      continue;
    }
    const parsed = parseHeadExtraAttributes(headExtras, nameIndex);
    if (!parsed) {
      const end = findTagEnd(headExtras, nameIndex);
      i = end === -1 ? headExtras.length : end;
      continue;
    }
    const serialized = serializeHeadExtraTag(tag, parsed.attrs);
    if (serialized !== null) out += serialized;
    i = parsed.end;
  }
  return out;
}

function serializeBodyScript(entry: string | DocumentBodyScript): string {
  const script: DocumentBodyScript = typeof entry === 'string' ? { src: entry } : entry;
  const attrs: string[] = [];
  if (script.defer === true) attrs.push('defer');
  if (script.type !== undefined) attrs.push(`type="${escapeAttr(script.type)}"`);
  if (script.src !== undefined) {
    if (isUnsafeUrlValue(script.src)) {
      throw new OpenElementError('OE_UNSAFE_URL_SINK', 'Unsafe script URL');
    }
    attrs.push(`src="${escapeAttr(script.src)}"`);
  }
  if (script.src !== undefined && script.islandTags && script.islandTags.length > 0) {
    attrs.push(`data-oe-islands="${escapeAttr(script.islandTags.join(' '))}"`);
  }
  const body = script.src ? '' : escapeInlineScript(script.code ?? script.inline ?? '');
  return attrs.length > 0
    ? `<script ${attrs.join(' ')}>${body}</script>`
    : `<script>${body}</script>`;
}

function wrapBodyDocument(body: SsrNode, options: DocumentBodyWrapOptions): string {
  const title = options.title ?? 'openElement';
  const lang = options.lang ?? 'en';
  const metaTags: string[] = [];
  if (options.meta?.description) {
    metaTags.push(`  <meta name="description" content="${escapeAttr(options.meta.description)}">`);
  }
  for (const tag of options.meta?.tags ?? []) {
    const attrs: string[] = [];
    for (const [key, value] of Object.entries(tag)) {
      if (!isSafeAttributeName(key)) {
        throw new OpenElementError(
          'OE_UNSAFE_ATTR_NAME',
          `wrapInDocument: unsafe meta attribute name: ${JSON.stringify(key)}`,
          { reason: 'Meta attribute names must be safe HTML attribute names.' },
        );
      }
      attrs.push(`${key}="${escapeAttr(String(value))}"`);
    }
    if (attrs.length > 0) metaTags.push(`  <meta ${attrs.join(' ')}>`);
  }
  const linkTags: string[] = [];
  for (const link of options.links ?? []) {
    if (!link.rel || !link.href) continue;
    const relLower = link.rel.toLowerCase();
    const safeIconData =
      (relLower === 'icon' || relLower === 'shortcut icon') &&
      /^data:image\/(?:svg\+xml|png|gif|webp|avif|x-icon)[;,]/i.test(link.href.trimStart());
    if (isUnsafeUrlValue(link.href) && !safeIconData) {
      throw new OpenElementError('OE_UNSAFE_URL_SINK', 'Unsafe link URL');
    }
    const attrs = [`rel="${escapeAttr(link.rel)}"`, `href="${escapeAttr(link.href)}"`];
    if (link.hreflang) attrs.push(`hreflang="${escapeAttr(link.hreflang)}"`);
    linkTags.push(`  <link ${attrs.join(' ')}>`);
  }
  const scriptTags = (options.scripts ?? []).map(serializeBodyScript).join('\n  ');
  const structuredDataTags: string[] = [];
  for (const entry of options.structuredData ?? []) {
    const json = JSON.stringify(entry);
    if (typeof json === 'string') {
      structuredDataTags.push(
        `  <script type="application/ld+json">${json.replace(/</g, '\\u003C')}</script>`,
      );
    }
  }
  const styleLinks = (options.styleLinks ?? [])
    .filter((href) => typeof href === 'string' && href.length > 0)
    .map((href) => `  ${formatMarkedStyleLinkTag(href)}`);
  const entryPreloads = (options.entryPreloads ?? []).map((href) => {
    if (isUnsafeUrlValue(href)) {
      throw new OpenElementError('OE_UNSAFE_URL_SINK', 'Unsafe entry preload URL');
    }
    return `  <link rel="modulepreload" href="${escapeAttr(href)}" media="(scripting: enabled)">`;
  });
  const dangerousHead = (options.dangerouslyHeadFragments ?? []).map((fragment) => `  ${fragment}`);
  const headExtras = sanitizeBodyHeadExtras(
    options.headExtras ?? '',
    options.allowHeadExtrasScripts === true,
  );
  const metaBlock = metaTags.length > 0 ? `\n${metaTags.join('\n')}\n` : '';
  const linkBlock = linkTags.length > 0 ? `\n${linkTags.join('\n')}` : '';
  const structuredBlock =
    structuredDataTags.length > 0 ? `\n${structuredDataTags.join('\n')}\n` : '';
  const styleLinkBlock = styleLinks.length > 0 ? `\n${styleLinks.join('\n')}` : '';
  const fragmentBlock = dangerousHead.length > 0 ? `\n${dangerousHead.join('\n')}` : '';
  const preloadBlock = entryPreloads.length > 0 ? `\n${entryPreloads.join('\n')}` : '';
  const head = `<!DOCTYPE html>
<html lang="${escapeAttr(lang)}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>${metaBlock}${linkBlock}${structuredBlock}
  ${headExtras}${styleLinkBlock}${fragmentBlock}${preloadBlock}
</head>
<body>
  `;
  const scriptBlock = scriptTags.length > 0 ? `\n  ${scriptTags}` : '';
  const tail = `${scriptBlock}
</body>
</html>`;
  return `${head}${serializeSync(body)}${tail}`;
}
