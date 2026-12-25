/**
 * Peer-load and compile-call instrumentation (alpha15 Stage 3).
 *
 * Verifies in isolated child processes using synchronous Node module hooks
 * (`module.registerHooks`) that:
 *   1. OFF resolves and loads no Tailwind peer;
 *   2. The instrument is alive (a deliberate peer import is observed);
 *   3. Explicit `tailwind: true` mounts `@tailwindcss/vite`, compiles the
 *      component sheet through `@tailwindcss/node`, and emits both sheets
 *      with Preflight reset;
 *   4. Automatic package demand enables Tailwind without Preflight reset;
 *   5. `tailwind: false` conflicting with a required package fails closed
 *      before any peer resolve or load.
 */

import { spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  realpathSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, onTestFinished, test } from 'vitest';
import { PresetErrorCode } from '../src/internal/error-codes.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const routerSrc = join(here, '../src');
const ROUTER_SRC_URL = pathToFileURL(routerSrc).href;

const HOOK_REGISTRATION = `
import { registerHooks } from 'node:module';
const trace = (globalThis.__a15Trace = { resolves: [], loads: [] });
registerHooks({
  resolve(specifier, context, nextResolve) {
    trace.resolves.push(specifier);
    const result = nextResolve(specifier, context);
    if (result.url === ${JSON.stringify(import.meta.resolve('exsolve'))} && !context.parentURL?.startsWith('data:')) {
      const source = 'import { resolveModulePath as lookup } from ' + JSON.stringify(result.url) +
        '; export function resolveModulePath(id, opts) { globalThis.__a15Trace.resolves.push(id); return lookup(id, opts); }';
      return { url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true };
    }
    return result;
  },
  load(url, context, nextLoad) {
    trace.loads.push(url);
    return nextLoad(url, context);
  },
});
`;

interface ProbeConfig {
  tailwind?: boolean | { theme?: string[] };
  declarations?: Array<{
    packageName: string;
    tagName: string;
    required: boolean;
    dialect: string;
    sources: string[];
  }>;
  candidates?: string[];
  deliberateEngineLoad?: '@tailwindcss/vite';
}

interface Trace {
  plan: boolean;
  provider: string | null;
  errorCode: string | undefined;
  buildOk: boolean | undefined;
  buildError: string | undefined;
  deliberateLoad: string | undefined;
  componentRecord: string | undefined;
  cssAssets: Array<{ fileName: string; css: string }>;
  resolves: string[];
  loads: string[];
}

const PROBE = `
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const root = process.argv[2];
const config = JSON.parse(process.argv[3]);
const reportFile = process.argv[4];
const report = {
  plan: false,
  provider: null,
  errorCode: undefined,
  buildOk: undefined,
  buildError: undefined,
  deliberateLoad: undefined,
  componentRecord: undefined,
  cssAssets: [],
};
const emit = () => {
  const trace = globalThis.__a15Trace ?? { resolves: [], loads: [] };
  writeFileSync(
    reportFile,
    JSON.stringify({ ...report, resolves: trace.resolves, loads: trace.loads }),
    'utf8',
  );
};
const fail = (error) => {
  report.errorCode = error && error.code ? error.code : 'UNCODED:' + String(error).slice(0, 200);
  emit();
};

const { resolveStylePlan } = await import(${JSON.stringify(join(routerSrc, 'vite/internal/style-plan.ts'))});
const { createStyleBuildIntegration } = await import(${JSON.stringify(join(routerSrc, 'vite/internal/style-provider.ts'))});

let plan;
try {
  plan = resolveStylePlan({
    root,
    tailwind: config.tailwind,
    declarations: config.declarations ?? [],
  });
} catch (error) {
  fail(error);
}
if (plan === undefined) {
  if (config.deliberateEngineLoad !== undefined) {
    const { pathToFileURL } = await import('node:url');
    const { resolveModulePath } = await import(${JSON.stringify(import.meta.resolve('exsolve'))});
    const entry = resolveModulePath(config.deliberateEngineLoad, { from: ${JSON.stringify(here)} });
    await import(pathToFileURL(entry));
    report.deliberateLoad = config.deliberateEngineLoad;
  }
  emit();
}
report.plan = true;
report.provider = plan.provider;

let integration;
try {
  integration = await createStyleBuildIntegration({
    root,
    plan,
    componentSheetCandidates: () => config.candidates ?? [],
  });
} catch (error) {
  fail(error);
}

const provider = integration.provider;
const { build } = await import(${JSON.stringify(import.meta.resolve('vite'))});
const scratch = dirname(reportFile);
const entryFile = join(scratch, 'entry.mjs');
writeFileSync(
  entryFile,
  [
    'import ' + JSON.stringify(provider.componentSheetSpecifier) + ';',
    'import ' + JSON.stringify(provider.documentSheetModule) + ';',
    '',
  ].join('\\n'),
  'utf8',
);
try {
  const result = await build({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [...integration.graphPlugins, ...integration.sheetPlugins],
    build: {
      write: false,
      outDir: join(scratch, 'dist'),
      emptyOutDir: false,
      rollupOptions: { input: { entry: entryFile } },
    },
  });
  report.buildOk = true;
  const output = Array.isArray(result) ? result[0].output : result.output;
  report.cssAssets = output
    .filter((item) => item.type === 'asset' && String(item.fileName).endsWith('.css'))
    .map((item) => ({ fileName: item.fileName, css: String(item.source) }));
} catch (error) {
  report.buildOk = false;
  report.buildError = String(error).slice(0, 400);
}
report.componentRecord = integration.componentRecord.fileName;
emit();
`;

function probe(root: string, config: ProbeConfig): Trace {
  const scratch = mkdtempSync(join(tmpdir(), 'oe-a15-instrument-'));
  try {
    const script = join(scratch, 'probe.mjs');
    const reportFile = join(scratch, 'report.json');
    writeFileSync(script, PROBE, 'utf8');
    const childEnv: NodeJS.ProcessEnv = { ...process.env };
    delete childEnv.NODE_PATH;
    const run = spawnSync(
      process.execPath,
      [
        '--import',
        `data:text/javascript,${encodeURIComponent(HOOK_REGISTRATION)}`,
        script,
        root,
        JSON.stringify(config),
        reportFile,
      ],
      { encoding: 'utf8', env: childEnv, maxBuffer: 16 * 1024 * 1024 },
    );
    let raw: string;
    try {
      raw = readFileSync(reportFile, 'utf8');
    } catch {
      throw new Error(
        `the probe produced no report (status ${run.status}):\n${run.stdout}\n${run.stderr}`,
      );
    }
    return JSON.parse(raw) as Trace;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function bareRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'oe-a15-bare-app-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'package.json'), '{"name":"a15-bare-app","type":"module"}\n', 'utf8');
  return root;
}

function tailwindRoot(): string {
  const root = bareRoot();
  const entry = fileURLToPath(import.meta.resolve('tailwindcss'));
  let dir = dirname(entry);
  for (let depth = 0; depth < 6; depth += 1) {
    if (basename(dir) === 'tailwindcss') break;
    dir = dirname(dir);
  }
  mkdirSync(join(root, 'node_modules'), { recursive: true });
  symlinkSync(realpathSync(dir), join(root, 'node_modules', 'tailwindcss'));
  return root;
}

const tailwindEntries = (trace: Trace): string[] =>
  [...trace.resolves, ...trace.loads].filter(
    (entry) =>
      entry.includes('tailwindcss') &&
      !entry.startsWith('.') &&
      !entry.startsWith(`${ROUTER_SRC_URL}/`),
  );

const tailwindLoads = (trace: Trace): string[] =>
  trace.loads.filter(
    (url) =>
      url.includes('tailwindcss') && !url.startsWith('.') && !url.startsWith(`${ROUTER_SRC_URL}/`),
  );

const emittedCss = (trace: Trace, fileName: string | undefined): string | undefined =>
  fileName === undefined
    ? undefined
    : trace.cssAssets.find((asset) => asset.fileName === fileName)?.css;

test('no declaration and no requirement resolves no engine and compiles nothing', () => {
  const trace = probe(bareRoot(), {});
  expect(trace.plan, 'no declaration selects nothing').toBe(false);
  expect(trace.resolves.length, 'the instrument heard the process').toBeGreaterThan(10);
  expect(tailwindEntries(trace), 'no Tailwind resolve or load').toEqual([]);
});

test('the instrument is alive: a deliberately loaded engine is observed with no plan', () => {
  const trace = probe(bareRoot(), { deliberateEngineLoad: '@tailwindcss/vite' });
  expect(trace.plan, 'the OFF plan still selected nothing').toBe(false);
  expect(trace.deliberateLoad, 'the probe ran the deliberate load').toBe('@tailwindcss/vite');
  expect(trace.resolves, 'the resolve attempt was observed').toContain('@tailwindcss/vite');
  expect(tailwindLoads(trace).length, 'the peer package was observed loading').toBeGreaterThan(0);
});

test('an explicit Tailwind declaration runs the official peer inside the graph', () => {
  const root = tailwindRoot();
  const trace = probe(root, { tailwind: true, candidates: ['gap-2'] });
  expect(trace.plan, 'an explicit declaration selects the pipeline').toBe(true);
  expect(trace.provider, 'the Tailwind provider was built').toBe('tailwind');
  expect(trace.errorCode).toBeUndefined();
  expect(trace.buildOk, 'the real build completed').toBe(true);

  expect(trace.resolves, 'the official Vite peer was resolved').toContain('@tailwindcss/vite');
  expect(trace.resolves, 'the official compiler was resolved through the peer').toContain(
    '@tailwindcss/node',
  );
  expect(tailwindLoads(trace).length, 'the peer packages loaded').toBeGreaterThan(1);
  const componentCss = emittedCss(trace, trace.componentRecord);
  expect(componentCss, 'the component sheet was emitted').toMatch(/\.gap-2\s*\{/);
  expect(trace.cssAssets.length, 'component + document entry').toBe(2);
  const documentCss = trace.cssAssets.find((asset) => asset.fileName !== trace.componentRecord);
  expect(documentCss?.css, 'application-owned document gets the reset').toContain('box-sizing');
});

test('an admitted package requirement enables the default engine with no declaration', () => {
  const root = tailwindRoot();
  const trace = probe(root, {
    declarations: [
      {
        packageName: '@acme/widgets',
        tagName: 'acme-widget',
        required: true,
        dialect: 'tailwind4',
        sources: [],
      },
    ],
    candidates: ['gap-2'],
  });
  expect(trace.plan, 'the admitted requirement enables the pipeline').toBe(true);
  expect(trace.provider, 'the default engine compiles it').toBe('tailwind');
  expect(trace.buildOk, 'the real build completed').toBe(true);
  expect(trace.resolves, 'the default engine’s peer was resolved').toContain('@tailwindcss/node');
  expect(emittedCss(trace, trace.componentRecord), 'the admitted candidate compiled').toMatch(
    /\.gap-2\s*\{/,
  );
  expect(trace.cssAssets.length, 'exactly the two sheets').toBe(2);
  const documentCss = trace.cssAssets.find((asset) => asset.fileName !== trace.componentRecord);
  expect(documentCss?.css, 'automatic mode never resets the application’s document').not.toContain(
    'box-sizing',
  );
});

test('a disabled entry that conflicts with an admitted requirement fails closed before any load', () => {
  const trace = probe(bareRoot(), {
    tailwind: false,
    declarations: [
      {
        packageName: '@acme/widgets',
        tagName: 'acme-widget',
        required: true,
        dialect: 'tailwind4',
        sources: [],
      },
    ],
  });
  expect(trace.errorCode, 'the conflict is a coded failure').toBe(
    PresetErrorCode.TAILWIND_REQUIRED_DISABLED,
  );
  expect(trace.plan, 'the plan never resolved').toBe(false);
  expect(tailwindEntries(trace), 'fail BEFORE any engine resolution or load').toEqual([]);
});
