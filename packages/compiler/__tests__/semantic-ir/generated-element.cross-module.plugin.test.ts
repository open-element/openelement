/**
 * B2c — the Vite plugin's cross-module recipe wiring (ADR-0185 D-2).
 *
 * The B2 first slice delivered the LANE contract but left `compiledElementPlugin`
 * unwired: no host option admitted a component-recipe module, the recipe lane
 * was never asked, and a real build kept the pre-slice `OEIR_LEAF_UNKNOWN_COMPONENT`
 * refusal at the island's imported tag. This suite pins the wiring:
 *
 * - the plugin asks the RECIPE lane for a host-marked module BEFORE the server
 *   function lane, and an unmarked component module keeps the pre-slice lane
 *   behavior (no recipe entry is invented);
 * - a module marked in both composition roles (island site + recipe) fails
 *   closed with the coded role conflict;
 * - an island importing an unmarked child keeps the old authored-tag refusal;
 * - a real Vite build (SSR and client) compiles the fixture: the island's child
 *   import resolves to the recipe module (content-only leaf plus frozen entry —
 *   no shell import, descriptor, default export or `customElements.define`) and
 *   the parent carries exactly ONE authored static import of the child entry.
 *
 * The build fixture is a temporary project built through `compiledElementPlugin`
 * itself, not through the lane functions: the emitted child import must resolve
 * through the real module graph.
 */

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { build } from 'vite';
import {
  compiledElementPlugin,
  type CompiledElementPluginOptions,
} from '../../src/internal/compiler/plugin.ts';
import { GENERATED_ELEMENT_DIAGNOSTIC } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { createClassCandidateRegistry } from '../../src/internal/compiler/tailwind-candidates.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';

const SIDECAR = `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({ root: 'shadow', ssr: true });
`;

const PARENT_SOURCE = `${SIDECAR}import { Child } from '../components/child.tsx';
export default function Root() {
  return <div class="root"><Child label="hello" /></div>;
}
`;

const CHILD_SOURCE = `export function Child(props) {
  return <p class="child">{props.label}</p>;
}
`;

const PARENT_ID = '/proj/app/islands/root.tsx';
const CHILD_ID = '/proj/app/components/child.tsx';

const LEAF_RUNTIME_ENTRY = join(
  REPO_ROOT,
  'packages/element/src/internal/compiled/leaf-runtime.ts',
);
const SHELL_ENTRY = join(
  REPO_ROOT,
  'packages/element/src/internal/compiled/generated-element/shell.ts',
);

/** The two host facts plus the resolver the router will eventually supply. */
function hostFacts(): CompiledElementPluginOptions {
  return {
    workspaceRoot: '/proj',
    generatedElementSite: (moduleId) =>
      moduleId === 'app/islands/root.tsx' ? { tag: 'x-root' } : null,
    generatedRecipeModule: (moduleId) =>
      moduleId === 'app/components/child.tsx' ? { components: ['Child'] } : null,
    generatedComponentModule: (specifier, importer) =>
      specifier === '../components/child.tsx' && importer === 'app/islands/root.tsx'
        ? { moduleId: 'app/components/child.tsx', components: ['Child'] }
        : null,
  };
}

type TransformHook = (
  this: unknown,
  code: string,
  id: string,
) => Promise<{ code: string; map: unknown } | null>;

type PluginDiagnosticRecord = {
  readonly message: string;
  readonly diagnostics?: ReadonlyArray<{ readonly code: string }>;
};

const transformContext = {
  error(error: unknown): never {
    throw error;
  },
};

function transformHook(options: CompiledElementPluginOptions): TransformHook {
  return (compiledElementPlugin(options).transform as unknown as TransformHook).bind(
    transformContext,
  );
}

/**
 * A transform hook whose Vite project root is resolved, the shape a real build
 * has: the plugin anchors `stableModuleId` on `config.root` first. Tests that
 * only pass `workspaceRoot` never exercise that anchor.
 */
function transformHookAtRoot(options: CompiledElementPluginOptions, root: string): TransformHook {
  const plugin = compiledElementPlugin(options) as unknown as {
    configResolved(config: { root: string }): void;
    transform: TransformHook;
  };
  plugin.configResolved({ root });
  return plugin.transform.bind(transformContext);
}

/** Run a transform that is expected to throw, and return the reported record. */
async function refuses(
  hook: TransformHook,
  code: string,
  id: string,
): Promise<PluginDiagnosticRecord> {
  try {
    await hook(code, id);
  } catch (error) {
    return error as PluginDiagnosticRecord;
  }
  throw new Error('the transform was expected to refuse, but it returned');
}

function importRows(code: string): string[] {
  return [...code.matchAll(/^import .*;$/gm)].map((match) => match[0]!);
}

describe('B2c plugin wiring: recipe lane before the server function lane', () => {
  test('a marked module compiles through the recipe lane, not the server lane', async () => {
    const hook = transformHook(hostFacts());
    const result = await hook(CHILD_SOURCE, CHILD_ID);
    expect(result).not.toBeNull();
    // The recipe lane's artifact: the frozen compiler-private entry.
    expect(result!.code).toContain('export const __oe_component_Child = Object.freeze({');
    // Nothing a server function module would carry appears instead.
    expect(result!.code).not.toContain('__h(');
    // The recipe module is content-only: no element tail of any kind.
    expect(result!.code).not.toContain('internal/compiled/generated-element/shell');
    expect(result!.code).not.toContain('__oeElementDescriptor');
    expect(result!.code).not.toContain('export default');
    expect(result!.code).not.toContain('customElements.define');
  });

  test('an unmarked component module keeps the pre-slice lane behavior', async () => {
    // No recipe host fact: the pre-slice lanes answer by their own admission
    // rules. Here the server function lane owns the exported JSX function and
    // refuses this body with its own dialect (OEC9013) — the recipe lane's
    // `OEIR_GENERATED_ELEMENT_*` dialect must not appear, and no frozen entry
    // may be invented for a module no host marked.
    const reported = await refuses(
      transformHook({ workspaceRoot: '/proj' }),
      CHILD_SOURCE,
      CHILD_ID,
    );
    expect(reported.message).not.toContain('OEIR_GENERATED_ELEMENT');
    expect(reported.message).toMatch(/OEC\d{4}/);
  });

  test('the island lane resolves an imported tag through the host resolver', async () => {
    const result = await transformHook(hostFacts())(PARENT_SOURCE, PARENT_ID);
    expect(result).not.toBeNull();
    expect(
      importRows(result!.code).filter((row) => row.includes('from "../components/child.tsx"')),
    ).toEqual([
      'import { __oe_component_Child as __oe_extComponent0 } from "../components/child.tsx";',
    ]);
    expect(result!.code).toContain('__oe_extComponent0.mount(');
  });

  test('an island importing an UNMARKED child keeps the old authored-tag refusal', async () => {
    // The pre-B2c plugin: no recipe facts and no component resolver. The
    // imported tag has no admitted cross-module target, so the lane keeps its
    // pre-slice refusal instead of emitting a missing export.
    const hook = transformHook({
      workspaceRoot: '/proj',
      generatedElementSite: (moduleId) =>
        moduleId === 'app/islands/root.tsx' ? { tag: 'x-root' } : null,
    });
    const reported = await refuses(hook, PARENT_SOURCE, PARENT_ID);
    expect(reported.message).toContain('OEIR_LEAF_UNKNOWN_COMPONENT');
  });

  test('a module marked in two composition roles fails closed with the coded conflict', async () => {
    const hook = transformHook({
      workspaceRoot: '/proj',
      generatedElementSite: () => ({ tag: 'x-root' }),
      generatedRecipeModule: () => ({ components: ['Root'] }),
    });
    const reported = await refuses(hook, PARENT_SOURCE, PARENT_ID);
    expect(reported.diagnostics?.map((diagnostic) => diagnostic.code)).toContain(
      GENERATED_ELEMENT_DIAGNOSTIC.MODULE_ROLE_CONFLICT,
    );
  });
});

describe('Windows module identity: the generated lane admits a win32 Vite id', () => {
  // The C2 harness (tests/fixtures/abi-package/run-consumer.ts) hand-writes the
  // site fact keyed by the documented compiler identity and feeds it Vite's
  // win32 id spelling. Before the identity fix, `stableModuleId` only anchored
  // ids starting with `/`, so every Windows id stayed absolute, the harness's
  // site predicate missed, the generated lane went inert, and the AUTHORED
  // cross-module import (`import { Leaf } from '@acme/leaf-kit/leaf'`) reached
  // Rolldown — the Windows ABI gate's `[MISSING_EXPORT] "Leaf"`.
  const WIN_ROOT = 'C:/Users/RUNNER~1/AppData/Local/Temp/oe-abi-c2/app';
  // A caller-supplied anchor may still be the native spelling.
  const WIN_ROOT_NATIVE = 'C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\oe-abi-c2\\app';

  const WINDOWS_ISLAND_SOURCE = `import { Leaf } from '@acme/leaf-kit/leaf';

function defineIslandConfig<T>(config: T): T {
  return config;
}

export const openElement = defineIslandConfig({ root: 'light', ssr: true });

export default function Root() {
  return (
    <div class="root">
      <Leaf label="hello" />
    </div>
  );
}
`;

  test('the C2 harness host facts see the documented project-relative id', async () => {
    const siteIds: string[] = [];
    const importerIds: string[] = [];
    const hook = transformHookAtRoot(
      {
        workspaceRoot: WIN_ROOT_NATIVE,
        // Exactly the C2 harness's hand-written fact: the documented identity.
        generatedElementSite: (moduleId) => {
          siteIds.push(moduleId);
          return moduleId === 'island.tsx' ? { tag: 'x-abi-root' } : null;
        },
        // The harness's host-contract simulator answers the packaged module's
        // admitted component; the declared entry is the convention name here,
        // so the fact carries no `entries` map (same shape as the harness).
        generatedComponentModule: (specifier, importerModuleId) => {
          importerIds.push(importerModuleId);
          return specifier === '@acme/leaf-kit/leaf'
            ? { moduleId: 'node_modules/@acme/leaf-kit/dist/leaf.js', components: ['Leaf'] }
            : null;
        },
      },
      WIN_ROOT,
    );

    const result = await hook(WINDOWS_ISLAND_SOURCE, `${WIN_ROOT}/island.tsx`);

    // The module is owned by the generated lane: it is rewritten, not passed
    // through to the bundler with the authored named import intact.
    expect(result).not.toBeNull();
    const externalImports = importRows(result!.code).filter((row) =>
      row.includes('from "@acme/leaf-kit/leaf"'),
    );
    expect(externalImports).toEqual([
      'import { __oe_component_Leaf as __oe_extComponent0 } from "@acme/leaf-kit/leaf";',
    ]);
    expect(importRows(result!.code).some((row) => /\{\s*Leaf\s*\}/.test(row))).toBe(false);

    // Both host facts are keyed by the project-relative POSIX identity, exactly
    // as documented — that is what makes the hand-written harness resolver and
    // the Router's production resolver agree on Windows.
    expect(siteIds).toContain('island.tsx');
    expect(importerIds).toEqual(['island.tsx']);
  });
});

// ─── Real Vite build: SSR + client ─────────────────────────────────────────

const fixtureRoots: string[] = [];

afterAll(() => {
  for (const root of fixtureRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** Write the two authored modules plus an entry under a fresh temp project. */
function writeFixture(): { root: string; entry: string } {
  // `realpathSync`: macOS `/var` is a symlink to `/private/var`, and Vite
  // hands the transform the real path — the host facts and the stable module
  // ids must anchor on the same root or no id is project-relative.
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'oe-b2c-cross-module-')));
  fixtureRoots.push(root);
  mkdirSync(join(root, 'app/islands'), { recursive: true });
  mkdirSync(join(root, 'app/components'), { recursive: true });
  writeFileSync(join(root, 'app/islands/root.tsx'), PARENT_SOURCE);
  writeFileSync(join(root, 'app/components/child.tsx'), CHILD_SOURCE);
  const entry = join(root, 'entry.ts');
  writeFileSync(entry, "import Root from './app/islands/root.tsx';\nexport default Root;\n");
  return { root, entry };
}

/** Record every module's final compiler output (the plugin runs at enforce pre). */
function capturePlugin(captured: Map<string, string>) {
  return {
    name: 'test:capture-compiled-modules',
    enforce: 'pre' as const,
    transform(code: string, id: string): null {
      captured.set(id.split('?', 1)[0]!, code);
      return null;
    },
  };
}

function fixtureOptions(): CompiledElementPluginOptions {
  return {
    // A temp project outside every checkout: the project root anchors the
    // stable module ids the host facts are keyed by.
    generatedElementSite: (moduleId) =>
      moduleId === 'app/islands/root.tsx' ? { tag: 'x-root' } : null,
    generatedRecipeModule: (moduleId) =>
      moduleId === 'app/components/child.tsx' ? { components: ['Child'] } : null,
    generatedComponentModule: (specifier, importer) =>
      specifier === '../components/child.tsx' && importer === 'app/islands/root.tsx'
        ? { moduleId: 'app/components/child.tsx', components: ['Child'] }
        : null,
  };
}

async function runBuild(
  root: string,
  entry: string,
  options: { readonly ssr: boolean },
): Promise<{ chunks: string[]; captured: Map<string, string> }> {
  const captured = new Map<string, string>();
  const result = await build({
    configFile: false,
    root,
    logLevel: 'error',
    resolve: {
      alias: [
        {
          find: /^@openelement\/element\/internal\/compiled\/leaf-runtime$/,
          replacement: LEAF_RUNTIME_ENTRY,
        },
        {
          find: /^@openelement\/element\/internal\/compiled\/generated-element\/shell$/,
          replacement: SHELL_ENTRY,
        },
      ],
    },
    oxc: { jsx: { runtime: 'automatic', importSource: '@openelement/element' } },
    plugins: [compiledElementPlugin(fixtureOptions()), capturePlugin(captured)],
    ...(options.ssr ? { ssr: { noExternal: true } } : {}),
    build: {
      write: false,
      minify: false,
      target: 'esnext',
      ssr: options.ssr ? true : undefined,
      outDir: join(root, options.ssr ? 'dist-ssr' : 'dist-client'),
      rollupOptions: { input: { entry } },
    },
  });
  const outputs = Array.isArray(result) ? result : [result];
  const chunks = outputs.flatMap((output) =>
    'output' in output
      ? (output.output as Array<{ type: string; code?: string }>)
          .filter((item) => item.type === 'chunk' && item.code !== undefined)
          .map((item) => item.code!)
      : [],
  );
  return { chunks, captured };
}

const IMPORTED_RECIPE_SOURCE = `import type { ChildProps } from './input';
export function Child(props: ChildProps) { return <span {...props}>child</span>; }
`;

test('a declared recipe uses the project types for an authored JSX spread', async () => {
  const { root, entry } = writeFixture();
  const child = join(root, 'app/components/child.tsx');
  const declaration = join(root, 'app/components/input.ts');
  writeFileSync(child, IMPORTED_RECIPE_SOURCE);
  writeFileSync(declaration, 'export interface ChildProps { title: string }');
  writeFileSync(
    join(root, 'app/islands/root.tsx'),
    PARENT_SOURCE.replace('label="hello"', 'title="recipe-title"'),
  );

  const id = 'app/components/child.tsx';
  const project = compiledElementPlugin().api.openElementProject;
  const scope = { root };
  const analyze = () =>
    project.analyzeGeneratedComponentModule(IMPORTED_RECIPE_SOURCE, id, child, scope);
  const compile = () =>
    project.compileGeneratedRecipeModule(
      IMPORTED_RECIPE_SOURCE,
      id,
      child,
      { recipeModule: { components: ['Child'] } },
      scope,
    );
  expect(analyze()?.components).toEqual(['Child']);
  expect(compile()?.code).toContain('export const __oe_component_Child = Object.freeze({');

  for (const ssr of [false, true]) {
    const { chunks, captured } = await runBuild(root, entry, { ssr });
    expect(captured.get(child)).toContain('export const __oe_component_Child = Object.freeze({');
    expect(captured.get(child)).not.toContain('./input');
    expect(chunks.join('\n')).toContain('recipe-title');
  }

  rmSync(declaration);
  project.invalidate(declaration, 'delete');
  expect(analyze()).toBeNull();
  expect(compile).toThrow(/cannot resolve the props type "ChildProps" from "\.\/input"/u);
});

describe('B2c end-to-end build: the real plugin path compiles the child recipe module', () => {
  test('SSR and client builds resolve the child recipe module and the island import', async () => {
    const { root, entry } = writeFixture();
    const parentFile = join(root, 'app/islands/root.tsx');
    const childFile = join(root, 'app/components/child.tsx');

    // SSR output: the parent island's descriptor/SSR producer plus the child
    // content module are one graph.
    const ssr = await runBuild(root, entry, { ssr: true });
    // Client output: the same graph through the client environment.
    const client = await runBuild(root, entry, { ssr: false });

    // Both real builds produced at least one chunk: an unresolved child entry
    // export or a half-compiled child module fails the build outright.
    expect(ssr.chunks.length).toBeGreaterThan(0);
    expect(client.chunks.length).toBeGreaterThan(0);
    // The island's own marker and the child's rendered content are both in the
    // built graph (the tag comes from the generated descriptor, the class from
    // the compiled child's mount/SSR body).
    expect(ssr.chunks.join('\n')).toContain('x-root');
    expect(client.chunks.join('\n')).toContain('x-root');
    expect(ssr.chunks.join('\n')).toContain('child');

    // The plugin compiled BOTH authored modules through the lane pipeline.
    const parent = ssr.captured.get(parentFile);
    const child = ssr.captured.get(childFile);
    expect(parent).toBeDefined();
    expect(child).toBeDefined();

    // The parent island carries exactly ONE authored static import of the
    // child entry, from the authored specifier.
    expect(
      importRows(parent!).filter((row) => row.includes('from "../components/child.tsx"')),
    ).toHaveLength(1);

    // The child is a content-only recipe module: no element class, no shell,
    // no descriptor, no default export and no registration.
    expect(child!).toContain('export const __oe_component_Child = Object.freeze({');
    expect(child!).not.toContain('internal/compiled/generated-element/shell');
    expect(child!).not.toContain('__oeElementDescriptor');
    expect(child!).not.toContain('export default');
    expect(child!).not.toContain('customElements.define');
  }, 120_000);
});

/**
 * B4 — class-candidate attribution for a multi-consumer recipe module
 * (ADR-0185 D-5).
 *
 * A recipe module has no root of its own, so its static class tokens belong to
 * the sheet scope of EACH importing root kind the host's import-graph scan
 * reports (`consumers`). The registry row is per (module identity, root kind):
 * two importer islands of one kind are ONE row, and a module imported by a
 * shadow and a light root contributes to BOTH sheets. The B2c placeholder that
 * registered `[]` is gone: a recipe module with tokens now registers them.
 */
describe('B4 class-candidate attribution: recipe module consumers', () => {
  const CLASSED_CHILD = `export function Child(props) {
  return <p class="child-token">{props.label}</p>;
}
`;

  function factOptions(
    registry: ReturnType<typeof createClassCandidateRegistry>,
    consumers: readonly ('light' | 'shadow')[],
  ): CompiledElementPluginOptions {
    return {
      workspaceRoot: '/proj',
      candidates: registry,
      generatedRecipeModule: (moduleId) =>
        moduleId === 'app/components/child.tsx' ? { components: ['Child'], consumers } : null,
    };
  }

  test('a shadow+light consumer registers the tokens in BOTH root-kind views, once each', async () => {
    const registry = createClassCandidateRegistry();
    const result = await transformHook(factOptions(registry, ['light', 'shadow']))(
      CLASSED_CHILD,
      CHILD_ID,
    );
    expect(result).not.toBeNull();
    expect(registry.allShadow()).toContain('child-token');
    expect(registry.allLight()).toContain('child-token');
    // Identity dedupe: one row per kind, one copy of the token in the union.
    expect(registry.forModule(CHILD_ID).filter((token) => token === 'child-token')).toHaveLength(1);
    expect(registry.all().filter((token) => token === 'child-token')).toHaveLength(1);
  });

  test('a single shadow consumer contributes to the component sheet only', async () => {
    const registry = createClassCandidateRegistry();
    await transformHook(factOptions(registry, ['shadow']))(CLASSED_CHILD, CHILD_ID);
    expect(registry.allShadow()).toContain('child-token');
    expect(registry.allLight()).not.toContain('child-token');
  });

  test('re-registration is authoritative: a dropped consumer kind drops its row', async () => {
    const registry = createClassCandidateRegistry();
    await transformHook(factOptions(registry, ['light', 'shadow']))(CLASSED_CHILD, CHILD_ID);
    expect(registry.allShadow()).toContain('child-token');
    // The same module is re-compiled with no shadow-root consumer left.
    await transformHook(factOptions(registry, ['light']))(CLASSED_CHILD, CHILD_ID);
    expect(registry.allShadow()).not.toContain('child-token');
    expect(registry.allLight()).toContain('child-token');
  });

  test('no consumer kind registers no candidates at all (no `[]` placeholder)', async () => {
    const registry = createClassCandidateRegistry();
    await transformHook(factOptions(registry, []))(CLASSED_CHILD, CHILD_ID);
    expect(registry.has()).toBe(false);
    expect(registry.all()).toEqual([]);
  });
});

// ─── A18-06 / #1818: props.children + depth-2 through the real plugin ──────

/**
 * The depth-2 closure and the caller-owned children channel are HOST-fact
 * driven: the plugin must hand the recipe lane the same `generatedComponentModule`
 * resolver the island lane gets, or a recipe child's own imported tag keeps the
 * pre-depth-2 refusal. This builds the three-module chain through the real Vite
 * graph (SSR and client) and pins the captured compiler output of each module.
 */
describe('A18-06 end-to-end build: children channel + depth-2 recipe closure', () => {
  const DEEP_ROOT = `${SIDECAR}import { Frame } from '../components/frame.tsx';
export default function DeepRoot() {
  return <div class="deep-root"><Frame label="hello"><b class="only">kid</b></Frame></div>;
}
`;

  const FRAME = `import { Leaf } from './leaf.tsx';
export function Frame(props) {
  return <p class="frame">{props.label}<Leaf label={props.label} /><span class="slot">{props.children}</span></p>;
}
`;

  const LEAF = `export function Leaf(props) {
  return <i class="leaf">{props.label}</i>;
}
`;

  const ROOT_ID = 'app/islands/deep-root.tsx';
  const FRAME_ID = 'app/components/frame.tsx';
  const LEAF_ID = 'app/components/leaf.tsx';

  function deepOptions(): CompiledElementPluginOptions {
    return {
      generatedElementSite: (moduleId) => (moduleId === ROOT_ID ? { tag: 'x-deep-root' } : null),
      generatedRecipeModule: (moduleId) => {
        if (moduleId === FRAME_ID) return { components: ['Frame'], children: ['Frame'] };
        if (moduleId === LEAF_ID) return { components: ['Leaf'] };
        return null;
      },
      generatedComponentModule: (specifier) => {
        if (specifier === '../components/frame.tsx') {
          return { moduleId: FRAME_ID, components: ['Frame'], children: ['Frame'] };
        }
        if (specifier === './leaf.tsx') return { moduleId: LEAF_ID, components: ['Leaf'] };
        return null;
      },
    };
  }

  async function buildDeep(root: string, entry: string, ssr: boolean) {
    const captured = new Map<string, string>();
    const result = await build({
      configFile: false,
      root,
      logLevel: 'error',
      resolve: {
        alias: [
          {
            find: /^@openelement\/element\/internal\/compiled\/leaf-runtime$/,
            replacement: LEAF_RUNTIME_ENTRY,
          },
          {
            find: /^@openelement\/element\/internal\/compiled\/generated-element\/shell$/,
            replacement: SHELL_ENTRY,
          },
        ],
      },
      oxc: { jsx: { runtime: 'automatic', importSource: '@openelement/element' } },
      plugins: [compiledElementPlugin(deepOptions()), capturePlugin(captured)],
      ...(ssr ? { ssr: { noExternal: true } } : {}),
      build: {
        write: false,
        minify: false,
        target: 'esnext',
        ssr: ssr ? true : undefined,
        outDir: join(root, ssr ? 'dist-ssr' : 'dist-client'),
        rollupOptions: { input: { entry } },
      },
    });
    const outputs = Array.isArray(result) ? result : [result];
    const chunks = outputs.flatMap((output) =>
      'output' in output
        ? (output.output as Array<{ type: string; code?: string }>)
            .filter((item) => item.type === 'chunk' && item.code !== undefined)
            .map((item) => item.code!)
        : [],
    );
    return { chunks, captured };
  }

  test('the recipe child resolves its own imported grandchild and the children wrapper', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'oe-a18-06-deep-')));
    fixtureRoots.push(root);
    mkdirSync(join(root, 'app/islands'), { recursive: true });
    mkdirSync(join(root, 'app/components'), { recursive: true });
    writeFileSync(join(root, 'app/islands/deep-root.tsx'), DEEP_ROOT);
    writeFileSync(join(root, 'app/components/frame.tsx'), FRAME);
    writeFileSync(join(root, 'app/components/leaf.tsx'), LEAF);
    const entry = join(root, 'entry.ts');
    writeFileSync(
      entry,
      "import DeepRoot from './app/islands/deep-root.tsx';\nexport default DeepRoot;\n",
    );

    const ssr = await buildDeep(root, entry, true);
    const client = await buildDeep(root, entry, false);
    expect(ssr.chunks.length).toBeGreaterThan(0);
    expect(client.chunks.length).toBeGreaterThan(0);
    // Every module compiled through the lane pipeline (no half-compiled module).
    const rootModule = ssr.captured.get(join(root, 'app/islands/deep-root.tsx'))!;
    const frameModule = ssr.captured.get(join(root, 'app/components/frame.tsx'))!;
    const leafModule = ssr.captured.get(join(root, 'app/components/leaf.tsx'))!;
    expect(rootModule).toBeDefined();
    expect(frameModule).toBeDefined();
    expect(leafModule).toBeDefined();

    // The island imports the child's frozen entry from the authored specifier.
    expect(
      importRows(rootModule).filter((row) => row.includes('from "../components/frame.tsx"')),
    ).toEqual([
      'import { __oe_component_Frame as __oe_extComponent0 } from "../components/frame.tsx";',
    ]);
    // DEPTH-2: the recipe child emits its own static import of the grandchild
    // entry and calls its phases.
    expect(importRows(frameModule).filter((row) => row.includes('from "./leaf.tsx"'))).toEqual([
      'import { __oe_component_Leaf as __oe_extComponent0 } from "./leaf.tsx";',
    ]);
    expect(frameModule).toContain('__oe_extComponent0.mount(');
    expect(frameModule).toContain('__oe_extComponent0.ssr(');
    // The children channel: the child's exported wrapper reads the caller's
    // renderer from props.children (ABI v1's ssr(props, host) unchanged).
    expect(frameModule).toContain(
      'return __oe_ssrComponent_Frame(__oe_props, __oe_host, __oe_props.children ?? null);',
    );
    // Both built graphs carry the deepest rendered markers.
    expect(ssr.chunks.join('\n')).toContain('leaf');
    expect(client.chunks.join('\n')).toContain('leaf');
  }, 120_000);
});
