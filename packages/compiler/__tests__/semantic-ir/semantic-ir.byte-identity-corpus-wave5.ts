/**
 * Wave-5 byte-identity corpus: the generated-leaf component/instance/emission/
 * structure families and the generated-element emitter families.
 *
 * Split out of `semantic-ir.byte-identity-testlib.ts` (test-ceiling split): the
 * authored cases and their corpus rows live here once, and the capture
 * machinery stays in the testlib. Every case is compiled through the production
 * entries and reduced to one sha256 per artifact kind there.
 */

import type { CorpusCase } from './semantic-ir.byte-identity-testlib.ts';

// ─── Wave-5 corpus: the component/instance/emission/structure families ──────

/** Lifecycle intrinsics admitted module-wide but with no retained owner. */
const LEAF_LIFECYCLE_NO_OWNER = `import { onConnect, onDispose } from '@openelement/element';
function LeafHooks(props) {
  const snapshot = props.label;
  onConnect(() => {
    globalThis.__oeHooksConnected = snapshot;
  });
  onDispose(() => {
    globalThis.__oeHooksConnected = undefined;
  });
  return <p class="leaf-hooks">{snapshot}</p>;
}
`;

/** A claimable dynamic text slot under a foster-parenting parser context. */
const LEAF_TEXT_CONTEXT_REFUSAL = `import { signal } from '@openelement/element';
function FosterText(props) {
  const count = signal(0);
  return (
    <table>
      <tbody>
        <tr>{count.value}</tr>
      </tbody>
    </table>
  );
}
`;

/** A component reference cycle: the mount graph must be refused, not run. */
const LEAF_MOUNT_CYCLE = `function Alpha(props) {
  return <b class="alpha"><Beta /></b>;
}
function Beta(props) {
  return <i class="beta"><Alpha /></i>;
}
function LeafCycle() {
  return <Alpha />;
}
`;

/** One reusable-JSX recipe inserted twice, plus a children projection. */
const LEAF_REPEATED_RECIPE = `function Twice(props) {
  const item = <span class="item">x</span>;
  return (
    <div class="twice">
      {item}
      {item}
      <p>{props.children}</p>
    </div>
  );
}
`;

/** Two static root siblings: the claimable static-sibling directory slice. */
const LEAF_STATIC_SIBLINGS = `function StaticSiblings() {
  return (
    <>
      <h1 class="title">Static</h1>
      <p class="body">bytes</p>
    </>
  );
}
`;

const GE_OWNER_TREE_SIDECAR = `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({
  tag: 'x-owner-tree',
  hydrate: 'load',
  root: 'light',
  ssr: true,
  properties: { seed: { default: 0 }, showChild: { default: true } },
});
`;

/** The retained depth-1 owner tree: hooks, context, property-change and error. */
const GE_OWNER_TREE = `import { onConnect, onDispose, onError, onPropertyChange, provideContext, useContext } from '@openelement/element';
import { Theme } from '../tokens.ts';
${GE_OWNER_TREE_SIDECAR}function Child(props: { seed: number }) {
  const snapshot = props.seed;
  onConnect(() => {
    globalThis.__oeChildConnected = snapshot;
  });
  onConnect((env: { host: unknown }) => {
    globalThis.__oeChildEnv = env;
  });
  onDispose(() => {
    globalThis.__oeChildConnected = undefined;
  });
  return <em class="child">{snapshot}</em>;
}
function Root(props: { seed: number; showChild: boolean }) {
  const local = props.seed;
  provideContext(Theme, () => props.seed);
  const theme = useContext(Theme);
  onPropertyChange(() => {
    globalThis.__oeChanged = local;
  });
  onError(() => {
    globalThis.__oeErrored = local;
  });
  return (
    <div class="owner-tree">
      <b>{local}</b>
      <span>{theme.value}</span>
      {props.showChild ? <Child seed={props.seed} /> : null}
    </div>
  );
}
export default Root;
`;

const GE_DEPTH2_SIDECAR = `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({
  tag: 'x-depth2',
  hydrate: 'load',
  root: 'light',
  ssr: true,
  properties: { label: { default: '' } },
});
`;

/** A depth-2 retained graph: the root retains a body that itself retains. */
const GE_DEPTH2_RETENTION = `${GE_DEPTH2_SIDECAR}function Grand(props: { label: string }) {
  const snapshot = props.label;
  return <b class="grand">{snapshot}</b>;
}
function Child(props: { label: string }) {
  const own = props.label;
  return (
    <span class="mid">
      <Grand label={own} />
    </span>
  );
}
function Root(props: { label: string }) {
  return (
    <div class="root">
      <Child label={props.label} />
    </div>
  );
}
export default Root;
`;

const GE_LIGHT_SLOTS_SIDECAR = `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({
  tag: 'x-slotted',
  hydrate: 'load',
  root: 'light',
  ssr: true,
  properties: { label: { default: '' } },
});
`;

/** The light-root slot-anchor producer: named and default slot fallbacks. */
const GE_LIGHT_SLOTS = `${GE_LIGHT_SLOTS_SIDECAR}function Slotted(props: { label: string }) {
  return (
    <article class="card">
      <slot name="head"></slot>
      <slot></slot>
      <p>{props.label}</p>
    </article>
  );
}
export default Slotted;
`;

const GE_CLOSED_SIDECAR = `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({
  tag: 'x-closed',
  root: 'closed',
  properties: { label: { default: '' } },
});
`;

/** The closed-root descriptor: the DSD template carries a closed shadow root. */
const GE_CLOSED_ROOT = `${GE_CLOSED_SIDECAR}function ClosedCard(props: { label: string }) {
  return (
    <section class="card">
      <h1 class="title">Closed</h1>
      <p>{props.label}</p>
    </section>
  );
}
export default ClosedCard;
`;

const GE_CLIENT_ONLY_SIDECAR = `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({
  tag: 'x-client-only',
  root: 'shadow',
  ssr: false,
  styles: ['./client-only.css'],
  properties: { label: { default: '' } },
});
`;

/** A client-only island: declared sheets arrive as real module-graph imports. */
const GE_CLIENT_ONLY = `${GE_CLIENT_ONLY_SIDECAR}function ClientOnly(props: { label: string }) {
  return (
    <div class="wrap">
      <span>{props.label}</span>
    </div>
  );
}
export default ClientOnly;
`;

/** The wave-5 emitter cases, in corpus order. */
export const WAVE5_EMITTER_CORPUS: readonly CorpusCase[] = [
  {
    name: 'leaf-lifecycle-no-owner',
    lane: 'leaf',
    file: '/proj/src/leaf-lifecycle.tsx',
    source: LEAF_LIFECYCLE_NO_OWNER,
    lifecycle: true,
  },
  {
    name: 'leaf-text-context-refusal',
    lane: 'leaf',
    file: '/proj/src/leaf-text-context.tsx',
    source: LEAF_TEXT_CONTEXT_REFUSAL,
  },
  {
    name: 'leaf-mount-cycle-refusal',
    lane: 'leaf',
    file: '/proj/src/leaf-cycle.tsx',
    source: LEAF_MOUNT_CYCLE,
  },
  {
    name: 'leaf-repeated-recipe',
    lane: 'leaf',
    file: '/proj/src/leaf-recipe.tsx',
    source: LEAF_REPEATED_RECIPE,
  },
  {
    name: 'leaf-static-siblings',
    lane: 'leaf',
    file: '/proj/src/leaf-static-siblings.tsx',
    source: LEAF_STATIC_SIBLINGS,
  },
  {
    name: 'ge-owner-tree-lifecycle-context',
    lane: 'generated-element',
    file: '/proj/app/islands/owner-tree.tsx',
    source: GE_OWNER_TREE,
    tag: 'x-owner-tree',
    root: 'light',
  },
  {
    name: 'ge-depth2-retention',
    lane: 'generated-element',
    file: '/proj/app/islands/depth2.tsx',
    source: GE_DEPTH2_RETENTION,
    tag: 'x-depth2',
    root: 'light',
  },
  {
    name: 'ge-light-slot-anchors',
    lane: 'generated-element',
    file: '/proj/app/islands/slotted.tsx',
    source: GE_LIGHT_SLOTS,
    tag: 'x-slotted',
    root: 'light',
  },
  {
    name: 'ge-closed-root',
    lane: 'generated-element',
    file: '/proj/app/islands/closed.tsx',
    source: GE_CLOSED_ROOT,
    tag: 'x-closed',
    root: 'closed',
  },
  {
    name: 'ge-client-only-island',
    lane: 'generated-element',
    file: '/proj/app/islands/client-only.tsx',
    source: GE_CLIENT_ONLY,
    tag: 'x-client-only',
    root: 'shadow',
  },
];
