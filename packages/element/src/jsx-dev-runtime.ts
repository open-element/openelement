import { jsx } from './jsx-runtime.ts';

export { Fragment, jsx, jsxs } from './jsx-runtime.ts';

/** Development JSX factory; fails closed like the production runtime. */
export function jsxDEV(
  _type: unknown,
  _props: unknown,
  _key?: unknown,
  _isStaticChildren?: boolean,
  _source?: unknown,
  _self?: unknown,
): never {
  return jsx(_type, _props, _key);
}
