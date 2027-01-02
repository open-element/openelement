import type { JSX } from '@openelement/element/jsx-runtime';
import { isTrustedHtml, unwrapTrustedHtml } from '@openelement/element/html';
import { OpenElementError } from '@openelement/protocol/errors';
import { escapeAttr, escapeHtml, isUnsafeUrlValue } from '@openelement/protocol/security';
import { markCurrentFormEnhance } from './runtime/render-context.ts';

const FORM_METHODS: ReadonlySet<string> = new Set(['get', 'post', 'dialog']);
const FORM_ENCTYPES: ReadonlySet<string> = new Set([
  'application/x-www-form-urlencoded',
  'multipart/form-data',
  'text/plain',
]);

/** Props for the `<Form>` component, the public native form API. */
export interface FormProps {
  action?: string;
  method?: string;
  enctype?: string;
  encType?: string;
  target?: string;
  novalidate?: boolean;
  noValidate?: boolean;
  enhance?: boolean;
  id?: string;
  name?: string;
  class?: string;
  className?: string;
  autocomplete?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'aria-describedby'?: string;
  children?: unknown;
}

function hasUnsafeControl(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function renderChildren(value: unknown): string {
  if (value == null || typeof value === 'boolean') return '';
  if (isTrustedHtml(value)) return unwrapTrustedHtml(value);
  if (Array.isArray(value)) return value.map(renderChildren).join('');
  if (typeof value === 'number' || typeof value === 'bigint') return String(value);
  return escapeHtml(String(value));
}

function formError(code: string, message: string, reason: string): OpenElementError {
  return new OpenElementError(code, message, { reason });
}

/** Render a native `<form>`; enhanced forms add `data-oe-enhance=""`. */
export function Form(props: FormProps): JSX.Element {
  const action = props.action;
  if (action !== undefined) {
    if (typeof action !== 'string' || hasUnsafeControl(action)) {
      throw formError(
        'OE_ROUTER_UNSAFE_FORM_ACTION',
        'Form action contains control characters.',
        'Control characters are not allowed in form action URLs.',
      );
    }
    if (isUnsafeUrlValue(action)) {
      throw formError(
        'OE_ROUTER_UNSAFE_FORM_ACTION',
        `Unsafe form action URL: ${action}`,
        'Script-bearing URL schemes are refused in SSR markup.',
      );
    }
  }
  const rawMethod = props.method ?? 'post';
  const method = rawMethod.toLowerCase();
  if (!FORM_METHODS.has(method)) {
    throw formError(
      'OE_ROUTER_INVALID_FORM_METHOD',
      `Unsupported form method: ${rawMethod}`,
      'Use get, post, or dialog.',
    );
  }
  const enctype = props.enctype ?? props.encType;
  if (enctype !== undefined) {
    if (hasUnsafeControl(enctype) || !FORM_ENCTYPES.has(enctype.toLowerCase())) {
      throw formError(
        'OE_ROUTER_INVALID_FORM_ENCTYPE',
        `Unsupported form enctype: ${enctype}`,
        'Use application/x-www-form-urlencoded, multipart/form-data, or text/plain.',
      );
    }
  }
  const target = props.target;
  if (target !== undefined) {
    if (typeof target !== 'string' || hasUnsafeControl(target)) {
      throw formError(
        'OE_ROUTER_UNSAFE_TARGET',
        'Form target contains control characters.',
        'Browsing context names must be plain text.',
      );
    }
    if (isUnsafeUrlValue(target)) {
      throw formError(
        'OE_ROUTER_UNSAFE_TARGET',
        `Unsafe form target: ${target}`,
        'Script-bearing URL schemes are refused in form targets.',
      );
    }
  }

  const parts: string[] = [`<form method="${escapeAttr(method)}"`];
  if (action !== undefined) parts.push(` action="${escapeAttr(action)}"`);
  if (enctype !== undefined) parts.push(` enctype="${escapeAttr(enctype.toLowerCase())}"`);
  if (target !== undefined) parts.push(` target="${escapeAttr(target)}"`);
  if (props.novalidate === true || props.noValidate === true) parts.push(' novalidate');
  if (props.id !== undefined) parts.push(` id="${escapeAttr(props.id)}"`);
  if (props.name !== undefined) parts.push(` name="${escapeAttr(props.name)}"`);
  const className = props.class ?? props.className;
  if (className !== undefined) parts.push(` class="${escapeAttr(className)}"`);
  if (props.autocomplete !== undefined) {
    parts.push(` autocomplete="${escapeAttr(props.autocomplete)}"`);
  }
  for (const key of ['aria-label', 'aria-labelledby', 'aria-describedby'] as const) {
    const value = props[key];
    if (value !== undefined) parts.push(` ${key}="${escapeAttr(value)}"`);
  }
  if (props.enhance === true) {
    parts.push(' data-oe-enhance=""');
    markCurrentFormEnhance();
  }
  parts.push('>');
  parts.push(renderChildren(props.children));
  parts.push('</form>');
  return parts.join('') as unknown as JSX.Element;
}
