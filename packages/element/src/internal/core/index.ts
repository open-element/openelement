/**
 * Internal core context and error type re-exports consumed by `public-runtime.ts`.
 * Pure runtime with zero `node:*` or Vite dependencies.
 */

export type { RenderError } from './errors.ts';
export {
  consumeContext,
  type Context,
  createContext,
  provideContext,
  releaseConsumedContext,
} from './signal-context.ts';
