import { OpenElementError } from '@openelement/protocol/errors';
import {
  isUnsafeUrlValue,
  STYLE_LINK_MARKER_ATTR,
  URL_SINK_ATTRIBUTES,
} from '@openelement/protocol/security';
import { isTrustedHtml, unwrapTrustedHtml, type TrustedHtml } from '../security.ts';
import { type RuntimeEnv, active, runInEnv } from './env.ts';
import { onCleanup, effect } from './signal.ts';

const setOrRemoveAttr = (el: Element, name: string, value: string | null): void =>
  value === null ? el.removeAttribute(name) : el.setAttribute(name, value);

/** Compile a static HTML template into a lazy, cached fragment cloner. */
export const tpl = (html: string): (() => DocumentFragment) => {
  let cached: HTMLTemplateElement | undefined;
  return () => {
    if (!cached) {
      cached = document.createElement('template');
      cached.innerHTML = html;
    }
    return cached.content.cloneNode(true) as DocumentFragment;
  };
};

/** Resolve a child-index path, skipping leading marked style links on shadow/fragment roots. */
export const walk = (root: Node, path: readonly number[]): Node => {
  let cur = root;
  for (let depth = 0; depth < path.length; depth++) {
    let idx = path[depth]!;
    if (!depth) {
      let child = cur.firstChild;
      while (child instanceof Element && child.matches(`link[${STYLE_LINK_MARKER_ATTR}]`)) {
        idx += 1;
        child = child.nextSibling;
      }
    }
    cur = cur.childNodes[idx]!;
  }
  return cur;
};

/** Bind reactive text content in place on a Text or Element node. */
export const tx = (node: Node, getter: () => unknown): void => {
  effect(() => {
    const val = getter();
    const next = val == null || val === false ? '' : String(val);
    if (node.textContent !== next) node.textContent = next;
  });
};

function applyAt(el: Element, name: string, v: unknown): void {
  const lower = name.toLowerCase();
  const attrName = lower === 'classname' ? 'class' : name;
  if (!/^(?!on|srcdoc|(inner|outer)html)[\w:.-]+$/.test(lower)) {
    throw new OpenElementError('OE_UNSAFE_ATTR_NAME', 'Unsafe');
  }
  const text = v == null ? '' : String(v);
  const asStringBoolean =
    lower.startsWith('aria-') ||
    lower === 'spellcheck' ||
    lower === 'draggable' ||
    lower === 'contenteditable';
  if (attrName === 'style' && v instanceof Object) {
    Object.assign((el as HTMLElement).style, { cssText: '' }, v);
  } else if (URL_SINK_ATTRIBUTES.has(lower)) {
    setOrRemoveAttr(el, attrName, v == null || v === false || isUnsafeUrlValue(text) ? null : text);
  } else if (
    (lower === 'readonly' ||
      typeof (el as unknown as Record<string, unknown>)[lower] === 'boolean') &&
    lower !== 'hidden' &&
    !asStringBoolean
  ) {
    const prop = lower === 'readonly' ? 'readOnly' : lower;
    const enabled = Boolean(v);
    (el as unknown as Record<string, unknown>)[prop] = enabled;
    el.toggleAttribute(lower, enabled);
  } else if (lower === 'value' && typeof (el as { value?: unknown }).value === 'string') {
    if ((el as HTMLInputElement).value !== text) (el as HTMLInputElement).value = text;
  } else {
    setOrRemoveAttr(
      el,
      attrName,
      v == null
        ? null
        : v === false
          ? asStringBoolean
            ? 'false'
            : null
          : v === true
            ? asStringBoolean
              ? 'true'
              : ''
            : v === '' && (attrName === 'class' || attrName === 'style')
              ? null
              : text,
    );
  }
}

/** Bind a reactive attribute/property with URL, ARIA, boolean and value handling. */
export const at = (el: Element, name: string, getter: () => unknown): void => {
  effect(() => applyAt(el, name, getter()));
};

/** Attach an event listener owned by the active cleanup scope. */
export const on = (
  target: EventTarget,
  event: string,
  handler: EventListener,
  options?: AddEventListenerOptions,
): void => {
  const env = active as RuntimeEnv | undefined;
  const fn: EventListener = env ? (ev) => runInEnv(env, () => handler(ev)) : handler;
  target.addEventListener(event, fn, options);
  onCleanup(() => target.removeEventListener(event, fn, options));
};

/** Create a mutable element ref handle. */
export const ref = <T extends Element = Element>(): { current: T | null } => ({ current: null });

/** Bind a ref handle or callback to an element. */
export const bindRef = <T extends Element>(
  r: { current: T | null } | ((el: T) => void),
  el: T,
): void => {
  if (typeof r === 'function') r(el);
  else r.current = el;
};

/** Move a node with state-preserving `moveBefore`, falling back to `insertBefore`. */
export const moveBefore = (parent: Node, node: Node, before: Node | null): void => {
  const p = parent as Node & { moveBefore?: (node: Node, before: Node | null) => void };
  if (typeof p.moveBefore === 'function' && parent.isConnected && node.isConnected) {
    p.moveBefore(node, before);
  } else {
    parent.insertBefore(node, before);
  }
};

/** Bind trusted HTML content reactively; unbranded strings fail closed. */
export const setHtml = (el: Element, getter: () => TrustedHtml | null | undefined): void => {
  effect(() => {
    const v = getter();
    if (v == null) el.textContent = '';
    else if (!isTrustedHtml(v)) throw new OpenElementError('OE_UNSAFE_HTML', 'html');
    else el.innerHTML = unwrapTrustedHtml(v);
  });
};
