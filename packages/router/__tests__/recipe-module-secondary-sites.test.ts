/**
 * B5 — the secondary single-module compile sites under a COMPOSING island
 * (b4-verify F5).
 *
 * The transform compiles an island through the cross-module entry when the dev
 * host has the recipe graph. Four side channels used to compile the same island
 * through the single-module entry, where an imported-component reference is
 * refused, and each caught that refusal: the first-paint sheet link and the
 * metadata carried no fact for a composing island (the blocks scan resolves its
 * unknown to the safe `true`). This file pins the two outcomes that matter:
 *
 * 1. the DEV FIRST-PAINT path compiles the composing island through the
 *    cross-module entry when the instance has the recipe graph, so its
 *    component-sheet link is published (the host is not silently skipped), and
 *    keeps the pre-slice refusal when no facts exist;
 * 2. the METADATA path cannot have the facts: the recipe graph is produced by a
 *    Vite host's `buildStart` scan from the Phase 1 declared-tag map and the
 *    bundler resolver, so it cannot precede this pass (and the standalone SSG
 *    scan runs before any plugin exists at all). The scan therefore records an
 *    EXPLICIT conservative refusal with the compiler's diagnostics — never an
 *    omitted record and never an invented lane/producer.
 */

const styleContext = {};

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { createOpenPluginState } from '../src/vite/plugin-config.ts';
import {
  devStyleComponentsPlugin,
  DEV_STYLE_LINKS_MODULE_ID,
} from '../src/vite/dev-style-components.ts';
import {
  registerIslandStyleDeclaration,
  resetIslandStyleDeclarations,
} from '../src/vite/internal/island-style-declarations.ts';
import { serverRenderedStyleEdgesPlugin } from '../src/vite/internal/style-assets-server-edges.ts';
import {
  ownsGeneratedLaneKind,
  resolveGeneratedElementHost,
} from '../src/vite/internal/ssg/generated-element-host-metadata.ts';
import type { DevStyleSession } from '../src/vite/internal/dev-style-session.ts';
import {
  createClassCandidateRegistry,
  stableModuleId,
  type GeneratedComponentModuleResolver,
} from '@openelement/compiler';
import type { RecipeModuleGraphScan } from '../src/vite/internal/recipe-module-graph.ts';

const CHILD_MODULE_ID = 'app/islands/child.tsx';

/**
 * The compiler identity the composing island has in the recipe graph:
 * `stableModuleId(absolutePath, root)`. The graph resolver's table is keyed by
 * it (`recipe-module-graph.ts`), and every transform normalizes before it asks.
 */
const IMPORTER_MODULE_ID = 'app/islands/card.tsx';

/** A shadow island whose ONLY styling is a static utility, and which composes. */
const COMPOSING_ISLAND = `import { defineIslandConfig } from '@openelement/router';
import { Child } from './child.tsx';

export const openElement = defineIslandConfig({ root: 'shadow', ssr: true });
export default function Card() {
  return <article class="p-4"><Child label="from-parent" /></article>;
}
`;

/**
 * The parent-side resolver fact the recipe scan produces for the imported child.
 * IMPORTER-ID AWARE on purpose: production keys the graph by the compiler's
 * stable module id (`IMPORTER_MODULE_ID`), so an absolute importer path
 * answers null here exactly as it would in the build. Both positive rows below
 * fail if a site passes the declaration's raw absolute path through instead of
 * normalizing it.
 */
const componentModules: GeneratedComponentModuleResolver = (specifier, importerModuleId) =>
  importerModuleId === IMPORTER_MODULE_ID && specifier === './child.tsx'
    ? { moduleId: CHILD_MODULE_ID, components: ['Child'] }
    : null;

/** The minimal authoritative-scan shape the dev state carries (the transform's facts). */
function recipeGraph(resolve: GeneratedComponentModuleResolver | null): RecipeModuleGraphScan {
  return {
    modules: new Map(),
    edges: [],
    resolve: resolve ?? (() => null),
    reexports: new Map(),
    notes: [],
    islandSeedCount: 1,
    recipeModuleCount: resolve === null ? 0 : 1,
  } as unknown as RecipeModuleGraphScan;
}

/** The provider gate the links module reads (`providerActive`), no engine is booted. */
const fakeSession = {
  setRoot: () => {},
  resolve: () => Promise.resolve(undefined),
  current: () => ({ provider: { id: 'unocss', componentSheetSpecifier: 'virtual:unocss-sheet' } }),
  onConfigurationChange: () => {},
  attach: () => {},
} as unknown as DevStyleSession;

let root = '';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'oe-b5-secondary-'));
  mkdirSync(join(root, 'app', 'islands'), { recursive: true });
  writeFileSync(join(root, 'app', 'islands', 'card.tsx'), COMPOSING_ISLAND);
});

afterEach(() => {
  resetIslandStyleDeclarations(styleContext);
  rmSync(root, { recursive: true, force: true });
});

/** The dev first-paint style-links module for the one scanned island. */
async function devStyleLinksModule(
  recipe: GeneratedComponentModuleResolver | null,
): Promise<{ state: ReturnType<typeof createOpenPluginState>; code: string }> {
  const state = createOpenPluginState({ islandsDir: 'app/islands' });
  state.ctx.phase1.islandFiles = ['card.tsx'];
  state.ctx.phase1.islandTagNames = ['card'];
  // The host records the resolved Vite root in `configResolved`; it is the anchor
  // the dev transform and the recipe scan normalize module ids with, so the
  // dev-style compile reads it from the state.
  state.viteRoot = root;
  state.recipeModuleGraph = recipeGraph(recipe);
  const plugin = devStyleComponentsPlugin(state, fakeSession);
  (plugin.configResolved as unknown as (config: { root: string; base: string }) => void)({
    root,
    base: '/',
  });
  const code = (await (plugin.load as unknown as (id: string) => Promise<string | null>)(
    DEV_STYLE_LINKS_MODULE_ID,
  )) as string;
  return { state, code };
}

describe('dev first-paint sheet link under a composing island', () => {
  test('the composing shadow island is NOT silently skipped when the recipe graph is present', async () => {
    const { code } = await devStyleLinksModule(componentModules);
    // One island fact: the tag maps to the shared component sheet. Before the
    // fix the single-module compile threw and this list was empty, so the DSD
    // declared no sheet and the first paint was unstyled.
    expect(code).toContain('[["card",["/.openElement/unocss-components.current.css"]]]');
    // The document list still carries the provider sheet (the light/document
    // half), not the island's per-tag row: it is a shadow host.
    expect(code).toContain('__setRequestTimeStyleSheetUrls(');
  });

  test('the scan keeps the pre-slice refusal when the instance has no recipe graph', async () => {
    const { code } = await devStyleLinksModule(null);
    // No facts ⇒ the single-module compile refuses the imported tag (the
    // transform reports that authored refusal); the link list falls back to the
    // provider document sheet only, and no per-tag component-sheet row is
    // invented for the island.
    expect(code).not.toContain('"card":');
    expect(code).toContain('__setRequestTimeStyleSheetUrls(');
  });
});

describe('metadata path: the composing island is recorded, never omitted', () => {
  test('the scan records an explicit lane-refused identity with the compiler diagnostic', () => {
    const identity = resolveGeneratedElementHost({
      source: COMPOSING_ISLAND,
      moduleId: 'app/islands/card.tsx',
      filePath: 'card.tsx',
      root: 'shadow',
      site: { tag: 'card' },
    });
    // Conservatively recorded: the scan cannot admit the module without the
    // recipe facts, and it carries the compiler's own authored diagnostic
    // instead of dropping the island or inventing a lane/producer. Consumers
    // keep the class-lane delivery (a lane-fact disagreement on the client
    // entry, not a refusal), and the transform stays authoritative.
    expect(identity.kind).toBe('lane-refused');
    if (identity.kind !== 'lane-refused') throw new Error('unreachable');
    expect(identity.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      'OEIR_LEAF_UNKNOWN_COMPONENT',
    ]);
    // The one consumer predicate treats it as NOT owned: the class/executor lane
    // keeps the delivery and no generated-lane claim is manufactured.
    expect(ownsGeneratedLaneKind(identity.kind)).toBe(false);
  });

  test('the same source is admitted by the cross-module entry the transform uses', async () => {
    const { compileGeneratedElementCrossModuleIfAdmitted } = await import('@openelement/compiler');
    const compiled = compileGeneratedElementCrossModuleIfAdmitted(
      COMPOSING_ISLAND,
      'app/islands/card.tsx',
      { site: { tag: 'card' }, componentModules },
    );
    expect(compiled).not.toBeNull();
    // The metadata refusal above is a SCAN-TIME limitation, not a shape refusal:
    // with the facts the island is the generated lane's producer.
    expect(compiled!.tag).toBe('card');
    expect(compiled!.classCandidates).toContain('p-4');
  });
});

describe('client build server-rendered style discovery under a composing island', () => {
  /**
   * Run the real discovery pass over ONE composed island root. `root` and the
   * island are on disk; the walk resolver answers the authored imports as the
   * build's bundler would for a module it never enters (the child import is a
   * static edge of the compile, not of the style walk).
   */
  async function discover(
    recipe: GeneratedComponentModuleResolver | null,
  ): Promise<ReturnType<typeof createClassCandidateRegistry>> {
    const islandFile = join(root, 'app', 'islands', 'card.tsx');
    registerIslandStyleDeclaration(styleContext, {
      tagName: 'card',
      root: 'shadow',
      moduleId: islandFile,
      filePath: 'card.tsx',
      islandsDir: join(root, 'app', 'islands'),
      specifiers: [],
    });
    const candidates = createClassCandidateRegistry();
    const plugin = serverRenderedStyleEdgesPlugin(
      styleContext,
      { files: [islandFile], specifiers: [] },
      { emit: async () => {} } as never,
      candidates,
      [],
      undefined,
      'auto',
      [],
      () => recipe,
    );
    (plugin.configResolved as unknown as (config: unknown) => void)({
      root,
      environments: {},
    });
    await (plugin.buildStart as unknown as (this: unknown) => Promise<void>).call({
      resolve: () => Promise.resolve(null),
      info: () => {},
      warn: () => {},
    });
    return candidates;
  }

  test('the composing island class tokens reach the component sheet when facts are supplied', async () => {
    const candidates = await discover(componentModules);
    const moduleId = stableModuleId(join(root, 'app', 'islands', 'card.tsx'), root);
    // The scan-only declaration plus the cross-module compile: the island's
    // static utility is a SHADOW candidate, exactly as the transform's
    // registration would have made it.
    expect(candidates.forModule(moduleId)).toContain('p-4');
    expect(candidates.allShadow()).toContain('p-4');
  });

  test('without facts the discovery keeps the pre-slice skip (documented fallback)', async () => {
    const candidates = await discover(null);
    const moduleId = stableModuleId(join(root, 'app', 'islands', 'card.tsx'), root);
    // The single-module compile refuses the imported tag; the discovery's catch
    // skips the module (the authoritative transform reports the diagnostic).
    expect(candidates.forModule(moduleId)).toEqual([]);
  });
});
