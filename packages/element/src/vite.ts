import { OpenElementError } from '@openelement/protocol/errors';

/** Wave-1 placeholder options; the Vite integration is wired in Wave 2. */
export interface ElementPluginOptions {
  readonly [key: string]: unknown;
}

/** Wave-1 placeholder for the OpenElement Vite plugin. */
export function element(_options?: ElementPluginOptions): never {
  throw new OpenElementError(
    'OE_VITE_NOT_IMPLEMENTED',
    'The OpenElement Vite integration is wired in Wave 2',
  );
}
