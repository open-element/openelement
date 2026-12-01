/**
 * Byte-identity corpus for the Alpha18 big-pass emitter split (L1) and the
 * wave-5 L2 semantic-core producer split.
 *
 * A structural split moves function families between modules. It must not
 * change one emitted byte, one source-map segment, one placement record, one
 * lowered expression or one diagnostic. This module owns the evidence: a
 * representative authored corpus compiled through the PRODUCTION entries (the
 * function frontend, the generated-leaf generator — mount, claim and SSR all
 * live in that one emitted module — the generated-element site lane, the
 * cross-module recipe lane, and the wave-5 L2 additions: the server-component
 * constructor lane, the module-semantics fact scan, the expression-lowering
 * text mechanics and the component-package producer), reduced to one sha256
 * per artifact kind.
 *
 * The snapshot is captured at the split's base commit, so "byte-identical to
 * the snapshot" IS "byte-identical to BASE". Regenerating it is a deliberate
 * act for an intentional emitted-bytes change, never a fix for an accidental
 * one:
 *
 *   OE_BYTE_IDENTITY_WRITE=1 pnpm exec vitest run --project compiler \
 *     packages/compiler/__tests__/semantic-ir/semantic-ir.byte-identity.test.ts
 *
 * The wave-5 L2 lane re-anchored the snapshot from `76d62721e` to its own base
 * `568a62367` when it added the four lanes below: the L1 digests are unchanged
 * by the re-anchor (the emitted bytes of the L1 lanes are identical at both
 * commits), and every case the wave adds is captured at the new base. From
 * that commit on, a green run is literally "BASE bytes, branch bytes,
 * identical" for the whole corpus.
 *
 * The corpus is authored, not discovered: every case is a small admitted module
 * shaped like the shapes the lanes actually serve (a counter, the reactive class
 * channel, conditions/lists, forms/refs/events, JSX spreads, destructured
 * props, early-return guard chains, the static SSR slice, a fail-closed site
 * refusal, the depth-2 cross-module children graph, the server constructor
 * artifact, module-semantics facts, lowered expression text and one staged
 * component package). Authored fixtures keep the snapshot readable and
 * stable; a fixture file corpus would make the snapshot move with unrelated
 * fixture edits.
 */

import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { CompiledElementError } from '../../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { generateLeafModule } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import {
  compileGeneratedElementCrossModuleIfAdmitted,
  compileGeneratedElementIfAdmitted,
} from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import {
  compileGeneratedRecipeModuleIfAdmitted,
  IN_BUILD_RECIPE_MODULE_OPTIONS,
} from '../../src/internal/compiler/semantic-ir/generated-element/recipe-module.ts';
import type { GeneratedComponentModuleResolver } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { ELEMENT_CLASSIFIER } from './testlib/element-classifier.ts';

/**
 * The commit whose emitted bytes the snapshot pins. `76d62721e` was the L1
 * split base; the wave-5 L2 lane re-anchored it to its own base `568a62367`
 * when it added the server-component, module-analysis, expression-lowering and
 * component-package lanes (the L1 digests are byte-equal at both commits, so
 * the re-anchor adds coverage without loosening the L1 gate).
 */
export const BYTE_IDENTITY_BASE_COMMIT = '568a62367';

/** Where the captured snapshot lives (next to this module). */
export const BYTE_IDENTITY_GOLDEN_PATH = fileURLToPath(
  new URL('./semantic-ir.byte-identity-golden.json', import.meta.url),
);

/**
 * One artifact kind the snapshot compares independently. The cross-module case
 * captures four modules (frame, grand, mid, parent), so it carries the kind per
 * module rather than one ambiguous `module`.
 */
export type ArtifactKind =
  | 'frontend'
  | 'module'
  | 'sourceMap'
  | 'placements'
  | 'diagnostics'
  | 'meta'
  | 'frameModule'
  | 'frameSourceMap'
  | 'frameMeta'
  | 'grandModule'
  | 'grandSourceMap'
  | 'grandMeta'
  | 'midModule'
  | 'midSourceMap'
  | 'midMeta'
  | 'parentModule'
  | 'parentSourceMap'
  | 'parentMeta'
  | 'parentDiagnostics'
  // Wave-5 L2 kinds (captured by semantic-ir.byte-identity-wave5-testlib.ts).
  | 'serverComponentModule'
  | 'serverComponentMap'
  | 'serverComponentMeta'
  | 'analysisFacts'
  | 'loweredText'
  | 'loweredAnchors'
  | 'loweredSpans'
  | 'loweredDiagnostics'
  | 'packageJson'
  | 'componentManifest'
  | 'packageFiles'
  | 'packageModules'
  | 'stagedTexts';

/** The artifact texts of one corpus case, keyed by kind. */
export type CaseArtifacts = Partial<Record<ArtifactKind, string>>;

/** One corpus case: an authored module plus the lane that must compile it. */
export interface CorpusCase {
  readonly name: string;
  readonly lane:
    | 'leaf'
    | 'generated-element'
    | 'cross-module'
    | 'server-component'
    | 'module-analysis'
    | 'expression-lowering'
    | 'component-package';
  readonly file: string;
  readonly source: string;
  /** The host's site fact; generated-element cases only. */
  readonly tag?: string;
  readonly root?: 'light' | 'shadow' | 'closed';
}

// ─── Corpus ─────────────────────────────────────────────────────────

const LEAF_COUNTER = `import { signal, computed } from '@openelement/element';
function Counter(props) {
  const count = signal(0);
  const doubled = computed(() => count.value * 2);
  return (
    <section data-count={count.value}>
      <p title={props.label}>{props.label}: {count.value} / {doubled.value}</p>
    </section>
  );
}
`;

const LEAF_CLASS_CHANNEL = `import { signal } from '@openelement/element';
function Card(props) {
  const active = signal(true);
  return (
    <article class={active.value ? 'card card-active' : 'card'}>
      <h1 class="title">{props.title}</h1>
      <i class={[props.tone, active.value && 'is-active']}>tone</i>
      <b class={{ base: true, hidden: !active.value }}>flags</b>
    </article>
  );
}
`;

const LEAF_LIST_CONDITION = `import { signal } from '@openelement/element';
function Board(props) {
  const items = signal([{ id: 'a', label: 'A' }, { id: 'c', label: 'C' }]);
  const open = signal(true);
  const count = signal(0);
  return (
    <section>
      <h1>{props.title}</h1>
      {open.value ? <p class="on">open</p> : <em class="off">closed</em>}
      <ul>{items.value.map((item) => <li key={item.id}>{item.label}: {count.value}</li>)}</ul>
      <ol>{items.value.map((item) => <li>{item.label}</li>)}</ol>
      <p id="draft" contenteditable="true">note</p>
    </section>
  );
}
`;

const LEAF_FORM = `import { signal } from '@openelement/element';
function Field(props) {
  const name = signal('');
  const hits = signal(0);
  return (
    <form>
      <label for="name">{props.label}</label>
      <input
        id="name"
        name="name"
        type="text"
        value={name.value}
        disabled={props.disabled}
        required
        onInput={() => (hits.value = hits.value + 1)}
      />
      <input id="probe" ref={(el) => (globalThis.__probe = el)} />
      <textarea value={props.note}></textarea>
      <select value={props.choice}>
        <option value="a">A</option>
        <option value="b">B</option>
      </select>
      <button type="submit" onClick={() => (hits.value = 0)}>Save</button>
    </form>
  );
}
`;

const LEAF_NESTED_COMPONENT = `function Badge(props) {
  return <span class="badge">{props.tone}</span>;
}
function Panel(props) {
  return (
    <article class="panel">
      <Badge tone={props.tone} />
      <h1>{props.title}</h1>
      <p>{props.children}</p>
    </article>
  );
}
`;

const GE_SIDECAR = `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({
  tag: 'page-customers-index',
  hydrate: 'load',
  root: 'shadow',
  properties: {
    denied: { default: false },
    empty: { default: false },
    label: { default: '' },
    rows: { attribute: false, default: [] },
    active: { default: false },
    tone: { default: '' },
  },
});
`;

/** The CRM index page root: derived local, guard chain, keyed list, class channel. */
const GE_EARLY_RETURN = `${GE_SIDECAR}function EarlyReturnPage(props: {
  denied: boolean;
  empty: boolean;
  label: string;
  rows: Array<{ id: string; label: string }>;
  active: boolean;
  tone: string;
}) {
  const label = props.label;
  if (props.denied) return <p id="denied" class="denied">denied:{label}</p>;
  if (props.empty) return <p id="empty" class="empty">none</p>;
  return (
    <ul id="rows" class={props.active ? 'rows rows-active' : 'rows'}>
      {props.rows.map((row) => <li key={row.id} data-id={row.id} class={props.tone}>{row.label}</li>)}
    </ul>
  );
}
export default EarlyReturnPage;
`;

const GE_FORM_SIDECAR = `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({
  tag: 'customer-form',
  hydrate: 'load',
  root: 'light',
  ssr: true,
  properties: {
    nameValue: { default: '' },
    nameError: { default: '' },
    submitText: { default: 'Save' },
  },
});
`;

/** The CRM form island: destructured props, setup-literal spread, boolean literals. */
const GE_FORM_DESTRUCTURED = `${GE_FORM_SIDECAR}interface CustomerFormProps {
  nameValue: string;
  nameError: string;
  submitText: string;
}
export default function CustomerForm({ nameValue, nameError, submitText }: CustomerFormProps) {
  const formAttrs = { method: 'post', class: 'form' };
  return (
    <form {...formAttrs}>
      <label for="name">Name</label>
      <input id="name" name="name" value={nameValue} required />
      <p class={nameError ? 'error' : 'ok'}>{nameError}</p>
      <button type="submit" disabled={nameValue === ''}>{submitText}</button>
    </form>
  );
}
`;

const GE_STATIC_SIDECAR = `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({
  tag: 'static-card',
  root: 'shadow',
  delegatesFocus: true,
  styles: ['./static-card.css'],
});
`;

/** The fully static slice: the compile-time SSR producer and the host producer. */
const GE_STATIC = `${GE_STATIC_SIDECAR}function StaticCard() {
  return (
    <section class="card" tabindex={0}>
      <h1>Static</h1>
      <p>bytes</p>
    </section>
  );
}
export default StaticCard;
`;

const GE_REFUSAL = `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({ tag: 'page-bad', root: 'shadow' });
function Bad(props) {
  return <p>{props.label}</p>;
}
export default Bad;
`;

const XM_FRAME_SOURCE = `export function Frame(props: { label: string }) {
  return <p class="frame">{props.label}<span class="slot">{props.children}</span></p>;
}
`;

const XM_GRAND_SOURCE = `export function Leaf(props: { label: string }) {
  return <b class="leaf">{props.label}</b>;
}
`;

const XM_MID_SOURCE = `import { Leaf } from './grand.tsx';
export function Mid(props: { label: string }) {
  return <section class="mid"><Leaf label={props.label} /><i class="own">{props.label}</i></section>;
}
`;

const XM_PARENT_SIDECAR = `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({
  tag: 'x-root',
  root: 'light',
  properties: { label: { default: '' } },
});
`;

const XM_PARENT_SOURCE = `${XM_PARENT_SIDECAR}import { Frame } from './child.tsx';
import { Mid } from './mid.tsx';
export default function Root(props: { label: string }) {
  return (
    <main class="root">
      <Frame label="x"><b class="only">child</b></Frame>
      <Mid label={props.label} />
    </main>
  );
}
`;

/** Every corpus case, in one stable order (the snapshot iterates this list). */
export const CORPUS: readonly CorpusCase[] = [
  {
    name: 'leaf-counter',
    lane: 'leaf',
    file: '/proj/src/leaf-counter.tsx',
    source: LEAF_COUNTER,
  },
  {
    name: 'leaf-class-channel',
    lane: 'leaf',
    file: '/proj/src/leaf-class-channel.tsx',
    source: LEAF_CLASS_CHANNEL,
  },
  {
    name: 'leaf-list-condition',
    lane: 'leaf',
    file: '/proj/src/leaf-list-condition.tsx',
    source: LEAF_LIST_CONDITION,
  },
  {
    name: 'leaf-form-refs-events',
    lane: 'leaf',
    file: '/proj/src/leaf-form.tsx',
    source: LEAF_FORM,
  },
  {
    name: 'leaf-nested-component',
    lane: 'leaf',
    file: '/proj/src/leaf-nested.tsx',
    source: LEAF_NESTED_COMPONENT,
  },
  {
    name: 'ge-early-return-guards',
    lane: 'generated-element',
    file: '/proj/app/islands/page-customers-index.tsx',
    source: GE_EARLY_RETURN,
    tag: 'page-customers-index',
    root: 'shadow',
  },
  {
    name: 'ge-form-destructured-spread',
    lane: 'generated-element',
    file: '/proj/app/islands/customer-form.tsx',
    source: GE_FORM_DESTRUCTURED,
    tag: 'customer-form',
    root: 'light',
  },
  {
    name: 'ge-static-ssr-slice',
    lane: 'generated-element',
    file: '/proj/app/islands/static-card.tsx',
    source: GE_STATIC,
    tag: 'static-card',
    root: 'shadow',
  },
  {
    name: 'ge-site-refusal',
    lane: 'generated-element',
    file: '/proj/app/islands/page-bad.tsx',
    source: GE_REFUSAL,
    tag: 'page-bad',
    root: 'shadow',
  },
  {
    name: 'xm-depth2-children',
    lane: 'cross-module',
    file: '/proj/app/islands/root.tsx',
    source: XM_PARENT_SOURCE,
    tag: 'x-root',
    root: 'light',
  },
];

// ─── Capture ────────────────────────────────────────────────────────

/**
 * Key-sorted JSON so an object's property order is never the thing a digest
 * depends on (the emitted TEXT is compared verbatim by its own digest).
 */
export function stableJson(value: unknown): string {
  const seen = JSON.stringify(value, (_key, inner: unknown) => {
    if (inner === null || typeof inner !== 'object' || Array.isArray(inner)) return inner;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(inner as Record<string, unknown>).sort()) {
      sorted[key] = (inner as Record<string, unknown>)[key];
    }
    return sorted;
  });
  return seen === undefined ? 'undefined' : seen;
}

/** The compiled-element error's diagnostics, in their emitted order. */
export function refusalArtifacts(error: unknown): CaseArtifacts {
  if (!(error instanceof CompiledElementError)) throw error;
  return { diagnostics: stableJson(error.diagnostics) };
}

function leafArtifacts(corpusCase: CorpusCase): CaseArtifacts {
  const frontend = compileFunctionModule(corpusCase.source, corpusCase.file, {
    importClassifier: ELEMENT_CLASSIFIER,
  });
  const frontendRecord = {
    diagnostics: frontend.diagnostics,
    module: frontend.module === null ? null : 'admitted',
  };
  if (frontend.module === null) {
    return { frontend: stableJson(frontendRecord), diagnostics: stableJson(frontend.diagnostics) };
  }
  const leaf = generateLeafModule(frontend.module, { authoredSource: corpusCase.source });
  return {
    frontend: stableJson(frontendRecord),
    module: leaf.module ?? 'null',
    sourceMap: stableJson(leaf.sourceMap),
    placements: stableJson(leaf.placements),
    diagnostics: stableJson(leaf.diagnostics),
    meta: stableJson({
      rootInstanceFactory: leaf.rootInstanceFactory,
      hostFeatures: leaf.hostFeatures,
      requiredBindings: leaf.requiredBindings,
      requiredProps: leaf.requiredProps,
      requiresPropsChanged: leaf.requiresPropsChanged,
      classCandidates: leaf.classCandidates,
    }),
  };
}

function generatedElementArtifacts(corpusCase: CorpusCase): CaseArtifacts {
  try {
    const compiled = compileGeneratedElementIfAdmitted(corpusCase.source, corpusCase.file, {
      site: { tag: corpusCase.tag!, root: corpusCase.root! },
      authoredSource: corpusCase.source,
    });
    if (compiled === null) return { diagnostics: 'declined' };
    return {
      module: compiled.code,
      sourceMap: stableJson(compiled.map),
      diagnostics: 'none',
      meta: stableJson({
        tag: compiled.tag,
        component: compiled.component,
        ssrHostExport: compiled.ssrHostExport,
        lightSsr: compiled.lightSsr,
        classCandidates: compiled.classCandidates,
        usesBlocks: compiled.usesBlocks,
      }),
    };
  } catch (error) {
    return refusalArtifacts(error);
  }
}

const XM_CHILD_MODULE_ID = 'app/components/frame.tsx';
const XM_GRAND_MODULE_ID = 'app/components/grand.tsx';
const XM_MID_MODULE_ID = 'app/components/mid.tsx';
const XM_CHILD_FILE = '/proj/app/components/frame.tsx';
const XM_GRAND_FILE = '/proj/app/components/grand.tsx';
const XM_MID_FILE = '/proj/app/components/mid.tsx';

const XM_FRAME_FACT = {
  moduleId: XM_CHILD_MODULE_ID,
  components: ['Frame'],
  children: ['Frame'],
} as const;

const XM_GRAND_FACT = { moduleId: XM_GRAND_MODULE_ID, components: ['Leaf'] } as const;

const XM_MID_FACT = { moduleId: XM_MID_MODULE_ID, components: ['Mid'] } as const;

/** The host's cross-module resolver: a stable module id per authored specifier. */
const XM_RESOLVER: GeneratedComponentModuleResolver = (specifier) => {
  if (specifier === './grand.tsx') return XM_GRAND_FACT;
  if (specifier === './child.tsx') return XM_FRAME_FACT;
  if (specifier === './mid.tsx') return XM_MID_FACT;
  return null;
};

function recipeModuleArtifacts(
  source: string,
  file: string,
  components: readonly string[],
  children: readonly string[],
  componentModules: GeneratedComponentModuleResolver | null,
  kinds: {
    readonly module: ArtifactKind;
    readonly sourceMap: ArtifactKind;
    readonly meta: ArtifactKind;
  },
): CaseArtifacts {
  const compiled = compileGeneratedRecipeModuleIfAdmitted(source, file, {
    recipeModule: { components, children },
    ...IN_BUILD_RECIPE_MODULE_OPTIONS,
    componentModules,
    authoredSource: source,
  });
  if (compiled === null) return { [kinds.module]: 'declined' };
  return {
    [kinds.module]: compiled.code,
    [kinds.sourceMap]: stableJson(compiled.map),
    [kinds.meta]: stableJson({
      components: compiled.components,
      classCandidates: compiled.classCandidates,
    }),
  };
}

function crossModuleArtifacts(corpusCase: CorpusCase): CaseArtifacts {
  const artifacts: CaseArtifacts = {
    ...recipeModuleArtifacts(XM_GRAND_SOURCE, XM_GRAND_FILE, ['Leaf'], [], null, {
      module: 'grandModule',
      sourceMap: 'grandSourceMap',
      meta: 'grandMeta',
    }),
    ...recipeModuleArtifacts(XM_MID_SOURCE, XM_MID_FILE, ['Mid'], [], XM_RESOLVER, {
      module: 'midModule',
      sourceMap: 'midSourceMap',
      meta: 'midMeta',
    }),
    ...recipeModuleArtifacts(XM_FRAME_SOURCE, XM_CHILD_FILE, ['Frame'], ['Frame'], null, {
      module: 'frameModule',
      sourceMap: 'frameSourceMap',
      meta: 'frameMeta',
    }),
  };
  try {
    const parent = compileGeneratedElementCrossModuleIfAdmitted(
      corpusCase.source,
      corpusCase.file,
      {
        site: { tag: corpusCase.tag!, root: corpusCase.root! },
        authoredSource: corpusCase.source,
        componentModules: XM_RESOLVER,
      },
    );
    if (parent === null) return { ...artifacts, parentModule: 'declined' };
    return {
      ...artifacts,
      parentModule: parent.code,
      parentSourceMap: stableJson(parent.map),
      parentMeta: stableJson({
        tag: parent.tag,
        component: parent.component,
        ssrHostExport: parent.ssrHostExport,
        lightSsr: parent.lightSsr,
        classCandidates: parent.classCandidates,
        usesBlocks: parent.usesBlocks,
      }),
    };
  } catch (error) {
    if (!(error instanceof CompiledElementError)) throw error;
    return { ...artifacts, parentDiagnostics: stableJson(error.diagnostics) };
  }
}

/** Capture one corpus case's artifact texts through its production lane. */
export function captureCase(corpusCase: CorpusCase): CaseArtifacts {
  switch (corpusCase.lane) {
    case 'leaf':
      return leafArtifacts(corpusCase);
    case 'generated-element':
      return generatedElementArtifacts(corpusCase);
    case 'cross-module':
      return crossModuleArtifacts(corpusCase);
    default:
      throw new Error(
        `${corpusCase.lane} is a wave-5 corpus lane: capture it through ` +
          'semantic-ir.byte-identity-wave5-testlib.ts',
      );
  }
}

/** sha256 of one artifact text. */
export function artifactDigest(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** The digest table one corpus subset stores: case name → artifact kind → sha256. */
export function digestCases(
  corpusCases: readonly CorpusCase[],
  capture: (corpusCase: CorpusCase) => CaseArtifacts,
): Record<string, Record<string, string>> {
  const table: Record<string, Record<string, string>> = {};
  for (const corpusCase of corpusCases) {
    const artifacts = capture(corpusCase);
    const digests: Record<string, string> = {};
    for (const kind of Object.keys(artifacts).sort()) {
      const text = artifacts[kind as ArtifactKind];
      if (text !== undefined) digests[kind] = artifactDigest(text);
    }
    table[corpusCase.name] = digests;
  }
  return table;
}

/** The L1 digest table (the wave-5 cases live in their own testlib). */
export function digestCorpus(): Record<string, Record<string, string>> {
  return digestCases(CORPUS, captureCase);
}
