/**
 * index.ts - Reactive signals powered by @preact/signals-core.
 *
 * @preact/signals-core (via the built-in preact-engine adapter) is the only
 * engine supported and verified by the package. Preact's own API is not
 * Element public API, and this internal barrel is not re-exported from the
 * package root; the root exposes only the protocol types and the
 * signal()/computed()/effect() framework functions.
 *
 * Architecture:
 *   Engine layer    -> @preact/signals-core adapter (preact-engine.ts)
 *   Framework layer -> User-friendly API: signal(), computed(), effect()
 *
 * @module ./index.ts
 */

// ─── Public types ───────────────────────────────────────────────
export type {
  ReadonlySignal,
  Signal,
  SignalEngine,
  SignalLike,
  Unsubscribe,
  WritableSignal,
} from '@openelement/protocol/signal';
export { isSignalLike, unwrapSignalLike } from './types.ts';

// ─── Framework layer ────────────────────────────────────────────
export { computed, effect, signal } from './preact-engine.ts';

export { runBatched as batch, runUntracked as untrack } from './preact-engine.ts';
