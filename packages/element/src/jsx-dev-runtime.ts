/** The development transform shares production JSX types and fails closed
 * if uncompiled JSX reaches the runtime. */
import type { JSX } from './jsx-runtime.ts';
import { jsxOutsideCompiler } from './internal/core/compile-lifecycle.ts';

/** Typechecking-only factory; fails closed when executed at runtime. */
export function jsxDEV(
  _type: unknown,
  _props: unknown,
  _key: unknown,
  _isStaticChildren: unknown,
  _source: unknown,
  _self: unknown,
): JSX.Element {
  return jsxOutsideCompiler();
}

export { Fragment, type JSX } from './jsx-runtime.ts';
