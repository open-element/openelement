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

const RAW_HTML = Symbol.for('oros.mdx.rawHtml');

export const Fragment = Symbol.for('oros.mdx.fragment');

function raw(value) {
  return { [RAW_HTML]: String(value) };
}

function renderChild(child) {
  if (child === null || child === undefined || child === false || child === true) return '';
  if (typeof child === 'string' || typeof child === 'number') return escapeHtml(String(child));
  if (Array.isArray(child)) return child.map(renderChild).join('');
  if (typeof child === 'object' && RAW_HTML in child) return child[RAW_HTML];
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
    if (/^on[A-Z]/u.test(name)) continue;
    if (value === true) {
      out += ` ${name}`;
    } else if (name === 'style' && typeof value === 'object') {
      const css = Object.entries(value)
        .filter(([, v]) => v !== undefined && v !== null)
        .map(([prop, v]) => `${prop.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())}:${v}`)
        .join(';');
      if (css) out += ` style="${escapeAttr(css)}"`;
    } else {
      out += ` ${name}="${escapeAttr(String(value))}"`;
    }
  }
  return out;
}

export function jsx(type, props = {}) {
  const { children, ...rest } = props ?? {};
  if (type === Fragment) return raw(renderChild(children));
  if (typeof type === 'function') {
    const result = type(props ?? {});
    return typeof result === 'object' && result !== null && RAW_HTML in result
      ? result
      : raw(renderChild(result));
  }
  if (typeof type !== 'string') return raw('');
  const attrs = serializeAttrs(rest);
  if (VOID_TAGS.has(type.toLowerCase())) return raw(`<${type}${attrs}>`);
  return raw(`<${type}${attrs}>${renderChild(children)}</${type}>`);
}

export const jsxs = jsx;
export const jsxDEV = jsx;

/** Extract serialized HTML string from a rendered MDX root element. */
export function renderMdxToHtml(node) {
  return typeof node === 'object' && node !== null && RAW_HTML in node
    ? node[RAW_HTML]
    : renderChild(node);
}
