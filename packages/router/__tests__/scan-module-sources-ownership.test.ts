/**
 * DUP-01: the Router's discovery scans read the SAME Compiler project the
 * build's transform compiles in.
 *
 * The retired shape was a module-level `compiledElementPlugin()` inside
 * `scan-module-sources.ts`: every scan created a second compiler project (its own
 * TypeScript project and module-graph cache) at import time, that no build
 * lifecycle ever reset, and the facts the scan read could never be the frozen
 * objects the transform's project cache already owned.
 *
 * This suite pins the replacement contract:
 *   - scan sources built from a build's project read that project's OWN frozen
 *     graph-fact objects (object identity — only a shared cache can answer `toBe`);
 *   - the phase-adopted project (client/SSR builds) is the same project;
 *   - a direct-scan source (CLI pre-flight/unit harness) owns an explicit project
 *     per sources object — two direct sources share nothing, so no module-level
 *     global exists to leak between scans.
 */
import { expect, test } from 'vitest';
import { compiledElementPlugin } from '@openelement/compiler';
import { ROUTER_MODULE_VOCABULARY } from '@openelement/protocol/module-vocabulary';
import { compilerProjectOf } from '../src/vite/internal/compiler-project.ts';
import {
  createDirectScanSources,
  createModuleScanSources,
} from '../src/vite/internal/scan-module-sources.ts';

const FILE = '/proj/app/routes/index.tsx';
const SOURCE = [
  "import { attachPageDescriptor } from '@openelement/router/internal/page';",
  "import './runtime';",
  "void import('./lazy');",
  'export function Page() {',
  '  return <probe-card />;',
  '}',
  'export default attachPageDescriptor(Page);',
].join('\n');

type PluginWithApi = ReturnType<typeof compiledElementPlugin> & {
  api: {
    analyzeModuleForGraph(source: string, file: string, vocabulary: readonly unknown[]): unknown;
  };
};

function analyzeThroughPluginApi(plugin: PluginWithApi): unknown {
  return plugin.api.analyzeModuleForGraph(SOURCE, FILE, ROUTER_MODULE_VOCABULARY);
}

test('scan sources read the build project’s own frozen graph facts', () => {
  const plugin = compiledElementPlugin() as PluginWithApi;
  const project = compilerProjectOf(plugin);
  const scans = createModuleScanSources(project);

  const facts = scans.analyzeRouterModule(SOURCE, FILE);
  expect(facts.dynamicImportSpecifiers).toEqual(['./lazy']);
  expect(facts.moduleSpecifiers).toEqual(['@openelement/router/internal/page', './runtime']);
  // The project cache freezes the shared view; a private scanner copy could not
  // hand back the same object the plugin api sees.
  expect(Object.isFrozen(facts)).toBe(true);
  expect(Object.isFrozen(facts.dynamicImportSpecifiers)).toBe(true);
  expect(analyzeThroughPluginApi(plugin)).toBe(facts);
  // Same (file, source, vocabulary) identity: a second scan reads the cached view.
  expect(scans.analyzeRouterModule(SOURCE, FILE)).toBe(facts);
});

test('a phase-adopted project is the project the scan sources read', () => {
  const emission = compiledElementPlugin({ clientBundle: true }) as PluginWithApi;
  const discovery = compiledElementPlugin() as PluginWithApi;
  // The client/SSR inline builds adopt the pre-flight owner exactly this way.
  expect(compilerProjectOf(emission).adoptProjectFrom(compilerProjectOf(discovery))).toBe(true);

  const scans = createModuleScanSources(compilerProjectOf(emission));
  const facts = scans.analyzeRouterModule(SOURCE, FILE);
  expect(analyzeThroughPluginApi(emission)).toBe(facts);
  expect(analyzeThroughPluginApi(discovery)).toBe(facts);
});

test('two direct-scan sources own two explicit projects (no module-level global)', () => {
  const first = createDirectScanSources();
  const second = createDirectScanSources();
  const firstFacts = first.analyzeRouterModule(SOURCE, FILE);
  const secondFacts = second.analyzeRouterModule(SOURCE, FILE);

  // Equal facts, distinct cache entries: nothing process-global is shared.
  expect(secondFacts).toEqual(firstFacts);
  expect(secondFacts).not.toBe(firstFacts);
  // Each direct source still keeps the one-frozen-view-per-key contract.
  expect(first.analyzeRouterModule(SOURCE, FILE)).toBe(firstFacts);
  expect(second.analyzeRouterModule(SOURCE, FILE)).toBe(secondFacts);
});

test('a populated emission project cannot replace its cache with another owner', () => {
  const emission = compiledElementPlugin({ clientBundle: true }) as PluginWithApi;
  const discovery = compiledElementPlugin() as PluginWithApi;
  const before = analyzeThroughPluginApi(emission);
  const separate = analyzeThroughPluginApi(discovery);
  expect(before).not.toBe(separate);
  expect(compilerProjectOf(emission).adoptProjectFrom(compilerProjectOf(discovery))).toBe(false);
  expect(analyzeThroughPluginApi(emission)).toBe(before);
  expect(analyzeThroughPluginApi(discovery)).toBe(separate);
});
