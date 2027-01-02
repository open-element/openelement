import {
  escapeAttr,
  escapeHtml,
  isTrustedHtml,
  unwrapTrustedHtml,
  type SsrNode,
} from '@openelement/element/html';
import { OpenElementError } from '@openelement/protocol/errors';
import {
  BLOCKED_HTTP_EQUIV,
  URL_SINK_ATTRIBUTES,
  isSafeAttributeName,
  isUnsafeUrlValue,
} from '@openelement/protocol/security';
import type {
  HeadEntry,
  HeadLink,
  HeadMeta,
  HeadScript,
  RouteHead,
  SpeculationRulesConfig,
  SpeculationRulesOption,
} from './types.ts';

/** CSS served for opt-in cross-document view transitions. */
export const VIEW_TRANSITION_CSS: string = [
  '@media (scripting: enabled) {',
  '  @view-transition { navigation: auto; }',
  '}',
  '@media (prefers-reduced-motion: reduce) {',
  '  @view-transition { navigation: none; }',
  '}',
  '',
].join('\n');

/** Default public path of the view-transition stylesheet. */
export const VIEW_TRANSITION_FILE: string = 'client/assets/oe-view-transition.css';

/** Options for {@link renderDocument} and {@link renderDocumentStream}. */
export interface DocumentOptions {
  lang?: string;
  title?: string;
  description?: string;
  ogImage?: string;
  favicon?: string;
  appHead?: readonly HeadEntry[];
  routeHead?: RouteHead;
  stylesheets?: readonly string[];
  scripts?: readonly (HeadScript | string)[];
  speculationRules?: SpeculationRulesOption;
  viewTransitions?: boolean | { href?: string };
  islandLoader?: { src: string; registry: Readonly<Record<string, string>> };
  body: SsrNode;
  bodyAttrs?: Readonly<Record<string, string | number | boolean | null | undefined>>;
  base?: string;
  nonce?: string;
}

interface NormalizedMeta {
  charset?: string;
  name?: string;
  property?: string;
  httpEquiv?: string;
  content?: string;
  media?: string;
}

interface NormalizedLink {
  rel: string;
  href: string;
  attributes: ReadonlyArray<readonly [string, string | boolean]>;
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function unsafeHead(message: string, reason: string): OpenElementError {
  return new OpenElementError('UNSAFE_HEAD_INJECTION', message, { reason });
}

function requireSafeUrl(value: unknown, field: string, allowEmpty = false): string {
  if (typeof value !== 'string' || (!allowEmpty && value.trim().length === 0)) {
    throw unsafeHead(`Head ${field} must be a non-empty URL string.`, 'Empty URLs are refused.');
  }
  if (hasControlChar(value)) {
    throw unsafeHead(
      `Head ${field} contains control characters.`,
      'Header/markup injection is refused.',
    );
  }
  if (isUnsafeUrlValue(value)) {
    throw unsafeHead(
      `Unsafe URL in head ${field}: ${value}`,
      'Script-bearing URL schemes are refused.',
    );
  }
  return value;
}

function joinBase(base: string | undefined, href: string): string {
  if (!base || base === '/' || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href) || href.startsWith('//')) {
    return href;
  }
  const prefix = base.endsWith('/') ? base.slice(0, -1) : base;
  return href.startsWith('/') ? `${prefix}${href}` : `${prefix}/${href}`;
}

function normalizeMeta(input: HeadMeta | Record<string, unknown>): NormalizedMeta {
  const record = input as Record<string, unknown>;
  const httpEquivRaw = record.httpEquiv ?? record['http-equiv'];
  const meta: NormalizedMeta = {
    ...(typeof record.charset === 'string' ? { charset: record.charset } : {}),
    ...(typeof record.name === 'string' ? { name: record.name } : {}),
    ...(typeof record.property === 'string' ? { property: record.property } : {}),
    ...(typeof httpEquivRaw === 'string' ? { httpEquiv: httpEquivRaw } : {}),
    ...(typeof record.content === 'string' ? { content: record.content } : {}),
    ...(typeof record.media === 'string' ? { media: record.media } : {}),
  };
  if (meta.httpEquiv !== undefined) {
    const lower = meta.httpEquiv.trim().toLowerCase();
    if (BLOCKED_HTTP_EQUIV.has(lower)) {
      throw unsafeHead(
        `Blocked meta http-equiv "${meta.httpEquiv}".`,
        'refresh, set-cookie and content-security-policy are not allowed in SSR head output.',
      );
    }
    if (hasControlChar(meta.httpEquiv)) {
      throw unsafeHead(
        'Meta http-equiv contains control characters.',
        'Markup injection is refused.',
      );
    }
  }
  if (meta.charset !== undefined && !/^[A-Za-z0-9._-]+$/.test(meta.charset)) {
    throw unsafeHead(`Invalid meta charset "${meta.charset}".`, 'Charset names are restricted.');
  }
  if (meta.name !== undefined && hasControlChar(meta.name)) {
    throw unsafeHead('Meta name contains control characters.', 'Markup injection is refused.');
  }
  if (meta.property !== undefined && hasControlChar(meta.property)) {
    throw unsafeHead('Meta property contains control characters.', 'Markup injection is refused.');
  }
  if (meta.content !== undefined && hasControlChar(meta.content)) {
    throw unsafeHead('Meta content contains control characters.', 'Markup injection is refused.');
  }
  return meta;
}

function metaKey(meta: NormalizedMeta): string {
  if (meta.charset !== undefined) return 'charset';
  if (meta.httpEquiv !== undefined) return `http-equiv:${meta.httpEquiv.toLowerCase()}`;
  if (meta.property !== undefined) return `property:${meta.property.toLowerCase()}`;
  if (meta.name !== undefined) return `name:${meta.name.toLowerCase()}`;
  return `other:${meta.content ?? ''}`;
}

function normalizeRouteMeta(routeHead: RouteHead | undefined): NormalizedMeta[] {
  const raw = routeHead?.meta;
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.map((entry) => normalizeMeta(entry));
  const out: NormalizedMeta[] = [];
  for (const [key, value] of Object.entries(raw as Record<string, string>)) {
    if (typeof value !== 'string') {
      throw unsafeHead(`Meta entry "${key}" must be a string.`, 'Record meta values are strings.');
    }
    if (key.startsWith('og:') || key.startsWith('twitter:')) {
      out.push(normalizeMeta({ property: key, content: value }));
    } else {
      out.push(normalizeMeta({ name: key, content: value }));
    }
  }
  return out;
}

function flattenArray<T>(value: T | readonly T[] | undefined): T[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? [...(value as readonly T[])] : [value as T];
}

function normalizeLink(input: HeadLink | Record<string, unknown>): NormalizedLink {
  const record = input as Record<string, unknown>;
  const rel = typeof record.rel === 'string' ? record.rel.trim() : '';
  if (!rel || /[\s"'<>]/.test(rel)) {
    throw unsafeHead(
      `Invalid head link rel: ${JSON.stringify(record.rel)}`,
      'rel must be a token.',
    );
  }
  const href = requireSafeUrl(record.href, 'link href');
  const known: ReadonlySet<string> = new Set([
    'rel',
    'href',
    'hreflang',
    'type',
    'as',
    'crossorigin',
    'crossOrigin',
    'title',
    'media',
    'sizes',
    'integrity',
    'referrerpolicy',
  ]);
  const attributes: Array<readonly [string, string | boolean]> = [];
  const seen = new Set<string>();
  const pushAttr = (name: string, value: unknown): void => {
    if (value === undefined || value === null || value === false) return;
    const attrName = name === 'crossOrigin' ? 'crossorigin' : name;
    if (!isSafeAttributeName(attrName) || !/^[a-zA-Z_:][a-zA-Z0-9_.:-]*$/.test(attrName)) {
      throw unsafeHead(`Unsafe link attribute "${name}"`, 'Attribute names are validated.');
    }
    const key = attrName.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    if (typeof value === 'boolean') {
      attributes.push([attrName, value]);
      return;
    }
    const text = String(value);
    if (hasControlChar(text)) {
      throw unsafeHead(
        `Control character in link attribute "${name}"`,
        'Markup injection is refused.',
      );
    }
    attributes.push([attrName, text]);
  };
  for (const key of [
    'hreflang',
    'type',
    'as',
    'crossorigin',
    'crossOrigin',
    'title',
    'media',
    'sizes',
    'integrity',
    'referrerpolicy',
  ]) {
    pushAttr(key, record[key]);
  }
  for (const [key, value] of Object.entries(record)) {
    if (known.has(key) || key === 'rel' || key === 'href') continue;
    pushAttr(key, value);
  }
  return { rel, href, attributes };
}

function renderMeta(meta: NormalizedMeta): string {
  let out = '<meta';
  if (meta.charset !== undefined) return `<meta charset="${escapeAttr(meta.charset)}">`;
  if (meta.name !== undefined) out += ` name="${escapeAttr(meta.name)}"`;
  if (meta.property !== undefined) out += ` property="${escapeAttr(meta.property)}"`;
  if (meta.httpEquiv !== undefined) out += ` http-equiv="${escapeAttr(meta.httpEquiv)}"`;
  if (meta.content !== undefined) out += ` content="${escapeAttr(meta.content)}"`;
  if (meta.media !== undefined) out += ` media="${escapeAttr(meta.media)}"`;
  out += '>';
  return out;
}

function renderLink(link: NormalizedLink): string {
  let out = `<link rel="${escapeAttr(link.rel)}" href="${escapeAttr(link.href)}"`;
  for (const [name, value] of link.attributes) {
    out += typeof value === 'string' ? ` ${name}="${escapeAttr(value)}"` : ` ${name}`;
  }
  return `${out}>`;
}

function sanitizeInlineScript(code: string): string {
  return code.replace(/<\/script/gi, '<\\/script');
}

function hasNonWhitespaceControl(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) return true;
    if (code === 0x7f) return true;
  }
  return false;
}

function isPlainJsonObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertJsonValue(value: unknown, path: string, ancestors: Set<object>): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw unsafeHead(
        `Structured data ${path} is not a finite number.`,
        'Only JSON values are allowed.',
      );
    }
    return;
  }
  if (typeof value !== 'object') {
    throw unsafeHead(`Structured data ${path} is not JSON data.`, 'Only JSON values are allowed.');
  }
  if (ancestors.has(value)) {
    throw unsafeHead(
      `Structured data ${path} is circular.`,
      'Structured data must be a JSON tree.',
    );
  }
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) assertJsonValue(value[i], `${path}[${i}]`, ancestors);
      return;
    }
    if (!isPlainJsonObject(value)) {
      throw unsafeHead(
        `Structured data ${path} is not a plain object.`,
        'Structured data must contain only plain JSON data.',
      );
    }
    for (const [key, item] of Object.entries(value)) {
      if (item === undefined) {
        throw unsafeHead(
          `Structured data ${path}.${key} is undefined.`,
          'Structured data must be plain JSON data.',
        );
      }
      assertJsonValue(item, `${path}.${key}`, ancestors);
    }
  } finally {
    ancestors.delete(value);
  }
}

function renderStructuredData(entries: readonly unknown[] | undefined, nonce?: string): string[] {
  const tags: string[] = [];
  for (const entry of entries ?? []) {
    if (!isPlainJsonObject(entry)) {
      throw unsafeHead(
        'Each structuredData entry must be a plain JSON-LD object.',
        'Structured data entries must be plain objects.',
      );
    }
    const ancestors = new Set<object>();
    ancestors.add(entry);
    for (const [key, value] of Object.entries(entry)) {
      if (value === undefined) {
        throw unsafeHead(
          `StructuredData.${key} is undefined.`,
          'Structured data must be plain JSON data.',
        );
      }
      assertJsonValue(value, key, ancestors);
    }
    const json = JSON.stringify(entry)
      .replaceAll('<', '\\u003c')
      .replaceAll('\u2028', '\\u2028')
      .replaceAll('\u2029', '\\u2029');
    const nonceAttr = nonce !== undefined ? ` nonce="${escapeAttr(nonce)}"` : '';
    tags.push(`<script type="application/ld+json"${nonceAttr}>${json}</script>`);
  }
  return tags;
}

function validateHeadTagAttributes(tagName: string, attrText: string): void {
  const invalid = (): OpenElementError =>
    unsafeHead(
      `Unsafe head fragment for <${tagName}>.`,
      'Head fragments may only contain safe meta, link and style elements.',
    );
  let index = 0;
  while (index < attrText.length) {
    while (index < attrText.length && /\s/.test(attrText[index]!)) index++;
    if (index >= attrText.length) break;
    if (attrText[index] === '/') {
      index++;
      if (index < attrText.length && !/\s/.test(attrText[index]!)) throw invalid();
      continue;
    }
    const nameMatch = /^[^\s=/>]+/.exec(attrText.slice(index));
    if (!nameMatch) throw invalid();
    const name = nameMatch[0]!;
    index += name.length;
    while (index < attrText.length && /\s/.test(attrText[index]!)) index++;
    let value: string | undefined;
    if (attrText[index] === '=') {
      index++;
      while (index < attrText.length && /\s/.test(attrText[index]!)) index++;
      const quote = attrText[index];
      if (quote === '"' || quote === "'") {
        index++;
        const end = attrText.indexOf(quote, index);
        if (end === -1) throw invalid();
        value = attrText.slice(index, end);
        index = end + 1;
      } else {
        const valueMatch = /^[^\s"'=<>`]+/.exec(attrText.slice(index));
        if (!valueMatch) throw invalid();
        value = valueMatch[0]!;
        index += value.length;
      }
    }
    const lower = name.toLowerCase();
    if (lower.startsWith('on') || !isSafeAttributeName(name)) throw invalid();
    if (value !== undefined) {
      if (hasNonWhitespaceControl(value)) throw invalid();
      if (/(?:^|[\s(])javascript:/i.test(value)) throw invalid();
      const isUrlSink = URL_SINK_ATTRIBUTES.has(lower);
      const isHttpEquiv = lower === 'http-equiv';
      if ((isUrlSink || isHttpEquiv) && value.includes('&')) {
        throw invalid();
      }
      if (isUrlSink && (isUnsafeUrlValue(value) || /^\s*(?:data|vbscript):/i.test(value))) {
        throw invalid();
      }
      if (isHttpEquiv && BLOCKED_HTTP_EQUIV.has(value.trim().toLowerCase())) {
        throw invalid();
      }
    }
  }
}

function validateHeadFragment(fragment: string): string {
  if (typeof fragment !== 'string') {
    throw unsafeHead('dangerouslyHeadFragments entries must be strings.', 'Invalid head fragment.');
  }
  if (hasNonWhitespaceControl(fragment)) {
    throw unsafeHead('Head fragment contains control characters.', 'Markup injection is refused.');
  }
  let index = 0;
  while (index < fragment.length) {
    if (/\s/.test(fragment[index]!)) {
      index++;
      continue;
    }
    if (fragment[index] !== '<') {
      throw unsafeHead(
        'Head fragment contains text outside an allowed element.',
        'Only top-level meta, link and style elements are accepted.',
      );
    }
    const tagMatch = /^<(meta|link|style)(?=\s|\/?>)/i.exec(fragment.slice(index));
    if (!tagMatch) {
      throw unsafeHead(
        'Head fragment contains a disallowed element.',
        'Only top-level meta, link and style elements are accepted.',
      );
    }
    const tagName = tagMatch[1]!.toLowerCase();
    let cursor = index + tagMatch[0].length;
    let quote: string | null = null;
    for (; cursor < fragment.length; cursor++) {
      const char = fragment[cursor]!;
      if (quote) {
        if (char === quote) quote = null;
        continue;
      }
      if (char === '"' || char === "'") {
        quote = char;
        continue;
      }
      if (char === '>') break;
    }
    if (cursor >= fragment.length || quote)
      throw unsafeHead('Unterminated head fragment.', 'Invalid head fragment.');
    const attrText = fragment.slice(index + tagMatch[0].length, cursor);
    validateHeadTagAttributes(tagName, attrText);
    index = cursor + 1;
    if (tagName === 'style') {
      const closePattern = /<\/style(?=[\s/>])/gi;
      closePattern.lastIndex = index;
      const closeMatch = closePattern.exec(fragment);
      if (!closeMatch) {
        throw unsafeHead('Unterminated head style fragment.', 'Invalid head fragment.');
      }
      const css = fragment.slice(index, closeMatch.index);
      if (/<\/style/i.test(css)) {
        throw unsafeHead('Unsafe head style fragment.', 'Nested style closing tags are refused.');
      }
      if (css.trim().length === 0)
        throw unsafeHead('Empty head style fragment.', 'Invalid head fragment.');
      if (/@import|javascript:|expression\(|behavior\s*:|-moz-binding/i.test(css)) {
        throw unsafeHead(
          'Unsafe CSS in head style fragment.',
          'Imports, script-bearing URLs and legacy behaviors are refused.',
        );
      }
      index = closeMatch.index + closeMatch[0].length;
      while (index < fragment.length && /\s/.test(fragment[index]!)) index++;
      if (fragment[index] !== '>') {
        throw unsafeHead('Malformed head style closing tag.', 'Invalid head fragment.');
      }
      index += 1;
    }
  }
  return fragment;
}

function renderScript(script: HeadScript, nonce?: string): string {
  const src = script.src;
  const inline = script.inline ?? script.code;
  if (src === undefined && inline === undefined) {
    throw unsafeHead('Head script requires src or inline code.', 'Empty scripts are refused.');
  }
  let out = '<script';
  if (script.classic === true) {
    if (script.defer === true) out += ' defer';
    if (script.async === true) out += ' async';
    if (src !== undefined) out += ` src="${escapeAttr(requireSafeUrl(src, 'script src'))}"`;
    if (nonce !== undefined) out += ` nonce="${escapeAttr(nonce)}"`;
    out += '>';
    if (inline !== undefined) out += sanitizeInlineScript(inline);
    return `${out}</script>`;
  }
  if (src !== undefined) out += ` src="${escapeAttr(requireSafeUrl(src, 'script src'))}"`;
  if (script.type !== undefined) {
    if (!/^[a-zA-Z0-9/+_.-]+$/.test(script.type)) {
      throw unsafeHead(`Invalid script type "${script.type}".`, 'Script MIME types are validated.');
    }
    out += ` type="${escapeAttr(script.type)}"`;
  } else if (src !== undefined) {
    out += ' type="module"';
  }
  if (script.defer === true) out += ' defer';
  if (script.async === true) out += ' async';
  const crossOrigin = script.crossOrigin ?? script.crossorigin;
  if (crossOrigin !== undefined && crossOrigin !== '') {
    out += ` crossorigin="${escapeAttr(crossOrigin)}"`;
  }
  if (script.integrity !== undefined) {
    if (hasControlChar(script.integrity)) {
      throw unsafeHead('Control character in script integrity.', 'Markup injection is refused.');
    }
    out += ` integrity="${escapeAttr(script.integrity)}"`;
  }
  for (const [name, value] of Object.entries(script.data ?? {})) {
    if (!/^data-[a-z0-9-]+$/.test(name)) {
      throw unsafeHead(
        `Invalid script data attribute "${name}".`,
        'Only data-* attributes are accepted.',
      );
    }
    out += ` ${name}="${escapeAttr(String(value))}"`;
  }
  if (nonce !== undefined) out += ` nonce="${escapeAttr(nonce)}"`;
  out += '>';
  if (inline !== undefined) out += sanitizeInlineScript(inline);
  return `${out}</script>`;
}

/** Build the Speculation Rules JSON object for the configured option. */
export function buildSpeculationRules(
  option: SpeculationRulesOption | undefined,
): Record<string, unknown> | null {
  if (option === undefined || option === false) return null;
  const config: SpeculationRulesConfig =
    option === true
      ? { mode: 'prerender' }
      : typeof option === 'string'
        ? { mode: option }
        : option;
  const mode = config.mode ?? 'prerender';
  const eagerness = config.eagerness ?? 'moderate';
  const exclusions: readonly string[] = [
    '/api',
    '/api/*',
    '/logout',
    '/logout/*',
    ...(config.exclude ?? []),
  ];
  const where = {
    and: [
      { href_matches: '/*' },
      ...exclusions.map((pattern) => ({ not: { href_matches: pattern } })),
      { not: { selector_matches: '.no-speculate' } },
      { not: { selector_matches: '[rel~=nofollow]' } },
    ],
  };
  return { [mode]: [{ where, eagerness }] };
}

interface HeadParts {
  head: string;
  tail: string;
}

function buildHeadParts(options: DocumentOptions): HeadParts {
  const appEntries = options.appHead ?? [];
  const routeHead = options.routeHead;
  const appHeadTitle = appEntries.find((entry) => typeof entry.title === 'string')?.title;
  const appHeadDescription = appEntries.find(
    (entry) => typeof entry.description === 'string',
  )?.description;
  const appHeadLang = appEntries.find((entry) => typeof entry.lang === 'string')?.lang;
  const title = routeHead?.title ?? appHeadTitle ?? options.title;
  const description = routeHead?.description ?? appHeadDescription ?? options.description;
  const lang = routeHead?.lang ?? appHeadLang ?? options.lang ?? 'en';
  if (hasControlChar(lang)) {
    throw unsafeHead('Invalid document lang.', 'Control characters are refused.');
  }

  const metaMap = new Map<string, NormalizedMeta>();
  const addMeta = (meta: NormalizedMeta): void => {
    metaMap.set(metaKey(meta), meta);
  };
  addMeta({ charset: 'UTF-8' });
  addMeta({ name: 'viewport', content: 'width=device-width, initial-scale=1' });
  if (description !== undefined) addMeta({ name: 'description', content: description });
  if (title !== undefined) addMeta({ property: 'og:title', content: title });
  if (description !== undefined) addMeta({ property: 'og:description', content: description });
  const ogImage = routeHead?.ogImage ?? routeHead?.og?.image ?? options.ogImage;
  if (ogImage !== undefined) {
    addMeta({ property: 'og:image', content: requireSafeUrl(ogImage, 'og:image') });
    addMeta({ name: 'twitter:card', content: 'summary_large_image' });
  }
  for (const entry of appEntries) {
    for (const meta of flattenArray(entry.meta)) addMeta(normalizeMeta(meta));
    for (const link of flattenArray(entry.link)) {
      if (link.rel.toLowerCase() === 'canonical' && typeof link.href === 'string') {
        addMeta({ property: 'og:url', content: requireSafeUrl(link.href, 'canonical') });
      }
    }
  }
  if (routeHead?.canonical !== undefined) {
    addMeta({ property: 'og:url', content: requireSafeUrl(routeHead.canonical, 'canonical') });
  }
  if (routeHead?.og !== undefined) {
    for (const [rawKey, value] of Object.entries(routeHead.og)) {
      if (typeof value !== 'string') {
        throw unsafeHead(`og entry "${rawKey}" must be a string.`, 'OG values are text.');
      }
      if (!/^[A-Za-z0-9:._-]+$/.test(rawKey)) {
        throw unsafeHead(`Invalid og key "${rawKey}".`, 'OG keys are tokens.');
      }
      const normalizedKey = rawKey.startsWith('og:') ? rawKey : `og:${rawKey}`;
      const isUrlValue = /(?:image|url|audio|video)$/i.test(rawKey);
      addMeta({
        property: normalizedKey,
        content: isUrlValue ? requireSafeUrl(value, normalizedKey) : value,
      });
    }
  }
  for (const meta of normalizeRouteMeta(routeHead)) addMeta(meta);

  const links: NormalizedLink[] = [];
  if (routeHead?.canonical !== undefined) {
    links.push(normalizeLink({ rel: 'canonical', href: routeHead.canonical }));
  }
  if (options.favicon !== undefined) {
    links.push(normalizeLink({ rel: 'icon', href: requireSafeUrl(options.favicon, 'favicon') }));
  }
  for (const entry of appEntries) {
    for (const link of flattenArray(entry.link)) links.push(normalizeLink(link));
  }
  for (const link of routeHead?.links ?? []) links.push(normalizeLink(link));
  for (const alternate of routeHead?.alternates ?? []) {
    if (typeof alternate !== 'object' || alternate === null || typeof alternate.href !== 'string') {
      throw unsafeHead(
        'Each head alternate requires an href string.',
        'Alternates are structured links.',
      );
    }
    if (alternate.hreflang !== undefined) {
      if (
        typeof alternate.hreflang !== 'string' ||
        !/^(?:x-default|[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*)$/.test(alternate.hreflang)
      ) {
        throw unsafeHead('Invalid alternate hreflang.', 'hreflang must be a language tag.');
      }
    }
    links.push(
      normalizeLink({
        rel: 'alternate',
        href: alternate.href,
        ...(alternate.hreflang === undefined ? {} : { hreflang: alternate.hreflang }),
      }),
    );
  }

  const structuredData = renderStructuredData(
    routeHead?.structuredData as readonly unknown[] | undefined,
    options.nonce,
  );
  const headFragments = (routeHead?.dangerouslyHeadFragments ?? []).map(validateHeadFragment);

  const stylesheetSet = new Set<string>();
  const stylesheetLinks: string[] = [];
  const addStylesheet = (href: unknown): void => {
    const safe = requireSafeUrl(href, 'stylesheet');
    if (stylesheetSet.has(safe)) return;
    stylesheetSet.add(safe);
    stylesheetLinks.push(`<link rel="stylesheet" href="${escapeAttr(safe)}">`);
  };
  for (const href of options.stylesheets ?? []) addStylesheet(href);
  for (const link of links) {
    if (link.rel.toLowerCase() === 'stylesheet') addStylesheet(link.href);
  }
  for (const href of routeHead?.stylesheets ?? []) addStylesheet(href);

  const scripts: string[] = [];
  const allScripts: HeadScript[] = [];
  for (const entry of options.scripts ?? []) {
    allScripts.push(typeof entry === 'string' ? { src: entry } : entry);
  }
  for (const entry of appEntries) allScripts.push(...flattenArray(entry.script));
  allScripts.push(...(routeHead?.scripts ?? []));
  for (const script of allScripts) scripts.push(renderScript(script, options.nonce));

  if (options.islandLoader) {
    const src = requireSafeUrl(options.islandLoader.src, 'island loader script');
    const registryJson = JSON.stringify(options.islandLoader.registry).split('<').join('\\u003c');
    const nonceAttr = options.nonce !== undefined ? ` nonce="${escapeAttr(options.nonce)}"` : '';
    scripts.push(
      `<script type="module" src="${escapeAttr(src)}"${nonceAttr} data-oe-islands="${escapeAttr(registryJson)}"></script>`,
    );
  }

  const rules = buildSpeculationRules(options.speculationRules);
  if (rules) {
    const json = JSON.stringify(rules).replaceAll('<', '\\u003c');
    const nonceAttr = options.nonce !== undefined ? ` nonce="${escapeAttr(options.nonce)}"` : '';
    scripts.push(`<script type="speculationrules"${nonceAttr}>${json}</script>`);
  }

  const viewTransitionHref =
    options.viewTransitions === true
      ? joinBase(options.base, `/${VIEW_TRANSITION_FILE}`)
      : typeof options.viewTransitions === 'object' && options.viewTransitions !== null
        ? requireSafeUrl(
            options.viewTransitions.href ?? joinBase(options.base, `/${VIEW_TRANSITION_FILE}`),
            'view transition stylesheet',
          )
        : null;

  let head = `<!doctype html><html lang="${escapeAttr(lang)}"><head>`;
  if (options.base && options.base !== '/') {
    head += `<base href="${escapeAttr(requireSafeUrl(options.base, 'base'))}">`;
  }
  for (const meta of metaMap.values()) head += renderMeta(meta);
  if (title !== undefined) head += `<title>${escapeHtml(title)}</title>`;
  for (const link of links) {
    if (link.rel.toLowerCase() === 'stylesheet') continue;
    head += renderLink(link);
  }
  for (const stylesheet of stylesheetLinks) head += stylesheet;
  if (viewTransitionHref !== null) {
    head += `<link rel="stylesheet" href="${escapeAttr(viewTransitionHref)}">`;
  }
  for (const fragment of headFragments) head += fragment;
  for (const tag of structuredData) head += tag;
  for (const script of scripts) head += script;
  head += '</head><body';
  for (const [name, value] of Object.entries(options.bodyAttrs ?? {})) {
    if (!isSafeAttributeName(name) || value === null || value === undefined || value === false) {
      if (!isSafeAttributeName(name)) {
        throw unsafeHead(`Unsafe body attribute "${name}".`, 'Attribute names are validated.');
      }
      continue;
    }
    if (value === true) {
      head += ` ${name}`;
      continue;
    }
    const text = String(value);
    if (hasControlChar(text)) {
      throw unsafeHead(
        `Control character in body attribute "${name}".`,
        'Markup injection is refused.',
      );
    }
    head += ` ${name}="${escapeAttr(text)}"`;
  }
  head += '>';
  return { head, tail: '</body></html>' };
}

function serializeBodySync(node: unknown): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string') return node;
  if (typeof node === 'number' || typeof node === 'bigint') return String(node);
  if (isTrustedHtml(node)) return unwrapTrustedHtml(node);
  if (Array.isArray(node)) return node.map(serializeBodySync).join('');
  if (typeof (node as { then?: unknown }).then === 'function') {
    throw new OpenElementError(
      'OE_ROUTER_RESPONSE_INVALID',
      'Render async page bodies with renderDocumentStream().',
      { reason: 'renderDocument() serializes synchronously.' },
    );
  }
  const iterable = (node as { [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator];
  if (typeof iterable === 'function') {
    throw new OpenElementError(
      'OE_ROUTER_RESPONSE_INVALID',
      'Render async iterable page bodies with renderDocumentStream().',
      { reason: 'renderDocument() serializes synchronously.' },
    );
  }
  return escapeHtml(String(node));
}

/** Render a complete HTML document synchronously. */
export function renderDocument(options: DocumentOptions): string {
  const parts = buildHeadParts(options);
  return `${parts.head}${serializeBodySync(options.body)}${parts.tail}`;
}

async function resolveBody(node: unknown, emit: (chunk: string) => void): Promise<void> {
  if (node === null || node === undefined || typeof node === 'boolean') return;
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
    for (const child of node) await resolveBody(child, emit);
    return;
  }
  if (typeof (node as { then?: unknown }).then === 'function') {
    await resolveBody(await (node as Promise<unknown>), emit);
    return;
  }
  const iterative = (node as { [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator];
  if (typeof iterative === 'function') {
    for await (const child of node as AsyncIterable<unknown>) await resolveBody(child, emit);
    return;
  }
  emit(escapeHtml(String(node)));
}

/**
 * Stream a complete HTML document: the validated `<head>` chunk is enqueued
 * immediately before any async body value resolves, then body chunks stream
 * in order and the tail closes the document.
 */
export function renderDocumentStream(options: DocumentOptions): ReadableStream<Uint8Array> {
  const parts = buildHeadParts(options);
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller): void {
      controller.enqueue(encoder.encode(parts.head));
      void (async (): Promise<void> => {
        try {
          await resolveBody(options.body, (chunk) => {
            controller.enqueue(encoder.encode(chunk));
          });
          controller.enqueue(encoder.encode(parts.tail));
          controller.close();
        } catch (error) {
          controller.error(error);
        }
      })();
    },
  });
}
