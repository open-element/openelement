/**
 * React-free JSX runtime for Oros MDX compilation.
 * Renders MDX elements and standard Web Components directly to safe HTML strings
 * with zero React / ReactDOM dependencies.
 */
import { escapeAttr, escapeHtml } from '@openelement/element/html';

const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

// Same intrinsic/custom-element tag grammar as the Element server runtime.
const TAG_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
// Raw-text, metadata and embedding elements never come from Markdown output;
// reject them fail-closed when an MDX expression or component tries to emit one.
const FORBIDDEN_TAGS = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'base',
  'meta',
  'link',
  'template',
]);
const FORBIDDEN_ATTRIBUTES = new Set(['innerhtml', 'outerhtml', 'srcdoc']);
const URL_ATTRIBUTES = new Set([
  'href',
  'src',
  'action',
  'formaction',
  'xlink:href',
  'poster',
  'cite',
  'data',
]);

// Module-private marker: untrusted objects cannot forge raw HTML by defining a
// well-known symbol property.
const RAW_HTML = new WeakMap();

export const Fragment = Symbol.for('oros.mdx.fragment');

function raw(value) {
  const node = {};
  RAW_HTML.set(node, String(value));
  return node;
}

function rawHtml(node) {
  if (typeof node !== 'object' || node === null) return undefined;
  return RAW_HTML.get(node);
}

function isSafeAttributeName(name) {
  return (
    /^[A-Za-z_:][A-Za-z0-9_.:-]*$/.test(name) &&
    !/^on/i.test(name) &&
    !FORBIDDEN_ATTRIBUTES.has(name.toLowerCase())
  );
}

const URL_SCHEME_CHARACTER_REFERENCE =
  /&(?:#[xX]([0-9a-fA-F]+);?|#([0-9]+);?|colon;|Tab;|NewLine;)/g;

function numericCharacterReference(hexDigits, decimalDigits) {
  const code =
    hexDigits !== undefined
      ? Number.parseInt(hexDigits, 16)
      : Number.parseInt(decimalDigits ?? '', 10);
  if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
    return '\uFFFD';
  }
  return String.fromCodePoint(code);
}

function decodeUrlSchemeCharacterReferences(value) {
  return value.replace(URL_SCHEME_CHARACTER_REFERENCE, (entity, hexDigits, decimalDigits) => {
    if (hexDigits !== undefined || decimalDigits !== undefined) {
      return numericCharacterReference(hexDigits, decimalDigits);
    }
    if (entity === '&colon;') return ':';
    return entity === '&Tab;' ? '\t' : '\n';
  });
}

function stripAsciiControls(value) {
  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) <= 32) {
      let out = value.slice(0, index);
      for (let rest = index + 1; rest < value.length; rest += 1) {
        if (value.charCodeAt(rest) > 32) out += value[rest];
      }
      return out;
    }
  }
  return value;
}

function hasUnsafeUrlScheme(value) {
  const decoded = value.includes('&') ? decodeUrlSchemeCharacterReferences(value) : value;
  if (!decoded.includes(':')) return false;
  return /^(javascript|vbscript|data):/i.test(stripAsciiControls(decoded));
}

function renderChild(child) {
  if (child === null || child === undefined || child === false || child === true) return '';
  if (typeof child === 'string' || typeof child === 'number') return escapeHtml(String(child));
  if (Array.isArray(child)) return child.map(renderChild).join('');
  const html = rawHtml(child);
  if (html !== undefined) return html;
  return escapeHtml(String(child));
}

function serializeAttrs(props) {
  let out = '';
  for (const [key, value] of Object.entries(props)) {
    if (
      key === 'children' ||
      key === 'key' ||
      value === undefined ||
      value === null ||
      value === false
    )
      continue;
    const name = key === 'className' ? 'class' : key === 'htmlFor' ? 'for' : key;
    if (!isSafeAttributeName(name)) {
      throw Error('Oros: unsafe document attribute ' + name);
    }
    if (value === true) {
      out += ` ${name}`;
    } else if (name === 'style' && typeof value === 'object') {
      const css = Object.entries(value)
        .filter(([, v]) => v !== undefined && v !== null)
        .map(([prop, v]) => `${prop.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())}:${v}`)
        .join(';');
      if (css) out += ` style="${escapeAttr(css)}"`;
    } else {
      const serialized = String(value);
      if (URL_ATTRIBUTES.has(name.toLowerCase()) && hasUnsafeUrlScheme(serialized)) {
        throw Error('Oros: unsafe URL in document attribute ' + name);
      }
      out += ` ${name}="${escapeAttr(serialized)}"`;
    }
  }
  return out;
}

export function jsx(type, props = {}) {
  const { children, ...rest } = props ?? {};
  if (type === Fragment) return raw(renderChild(children));
  if (typeof type === 'function') {
    const result = type(props ?? {});
    return rawHtml(result) !== undefined ? result : raw(renderChild(result));
  }
  if (typeof type !== 'string') return raw('');
  if (!TAG_PATTERN.test(type) || FORBIDDEN_TAGS.has(type.toLowerCase())) {
    throw Error('Oros: unsafe document element ' + type);
  }
  const attrs = serializeAttrs(rest);
  if (VOID_TAGS.has(type)) return raw(`<${type}${attrs}>`);
  return raw(`<${type}${attrs}>${renderChild(children)}</${type}>`);
}

export const jsxs = jsx;
export const jsxDEV = jsx;

/** Extract serialized HTML string from a rendered MDX root element. */
export function renderMdxToHtml(node) {
  const html = rawHtml(node);
  return html !== undefined ? html : renderChild(node);
}
