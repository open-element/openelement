/**
 * check-island-budget.ts — frozen production island closure measurement and
 * gzip-9 budget gate (B4-05).
 *
 * The harness compiles four canonical fixtures through the released
 * generated-element emitter, bundles each one with Vite/Rolldown using the
 * production client settings (`minify: 'oxc'`, production runtime-message /
 * probe defines, `OE_DOCUMENT_CLIENT_BUILD` transform define, ESM output) and
 * measures the static closure (entry chunk plus its static imports; lazy
 * chunks are reported separately). Per-chunk `gzip -9` bytes are summed the
 * same way the Router build ledger measures an island closure; merged gzip of
 * the concatenated closure is reported alongside for context.
 *
 * Chunk splitting mirrors the Router client build's element groups so a
 * single-island fixture keeps the same shared runtime / bootstrap / contract
 * chunk shape as a real app build.
 *
 * Usage:
 *   node tools/repo/check-island-budget.ts             # gate, one summary line
 *   node tools/repo/check-island-budget.ts --json      # machine payload
 *   node tools/repo/check-island-budget.ts --breakdown # human table + modules
 *   node tools/repo/check-island-budget.ts --report out.json
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build } from 'vite';
import { compileGeneratedElementCrossModuleIfAdmitted } from '@openelement/compiler';
import { emitSummary, reportPathArg } from './checker-io.ts';
import { isMainModule } from '../lib/is-main-module.ts';

export type FixtureName = 'light-counter' | 'shadow-dsd-scaffolder' | 'form-control' | 'list-todo';

export interface IslandFixture {
  readonly name: FixtureName;
  readonly tag: string;
  readonly root: 'light' | 'shadow';
  readonly file: string;
  readonly source: string;
  /** Expected production shell factory import in the compiled module. */
  readonly factory: string;
  /** Modules that must contribute bytes to the static closure. */
  readonly requiredModules: readonly string[];
  /** Capability modules that must not enter the static closure. */
  readonly forbiddenModules: readonly string[];
}

const RUNTIME_DIR = 'packages/element/src/internal/compiled';

/**
 * The four canonical island shapes. Keep them self-contained and deterministic:
 * the ceiling compares the same source on every run.
 */
export const ISLAND_FIXTURES: readonly IslandFixture[] = [
  {
    name: 'light-counter',
    tag: 'oe-light-counter',
    root: 'light',
    file: 'app/components/light-counter.tsx',
    factory: 'createDirectLightClient',
    requiredModules: [`${RUNTIME_DIR}/generated-element/direct-leaf-driver.ts`],
    forbiddenModules: [
      `${RUNTIME_DIR}/runtime/each-reconcile.ts`,
      `${RUNTIME_DIR}/runtime/context.ts`,
      `${RUNTIME_DIR}/generated-element/context.ts`,
      `${RUNTIME_DIR}/generated-element/form.ts`,
      `${RUNTIME_DIR}/generated-element/shell-internals.ts`,
      `${RUNTIME_DIR}/generated-element/shell-class.ts`,
      `${RUNTIME_DIR}/generated-element/direct-styles.ts`,
      'packages/element/src/open-element-theme.ts',
      'packages/element/src/open-element-styles.ts',
    ],
    source: `import { ref, signal } from '@openelement/element';

export const openElement = {
  hydrate: 'visible',
  root: 'light',
};

export default function LightCounter() {
  const count = signal(0);
  const reset = ref<HTMLButtonElement>();
  return (
    <div>
      <button type="button" onClick={() => count.value++}>{count.value}</button>
      <button
        type="button"
        ref={reset}
        onClick={() => {
          count.value = 0;
          reset.current?.focus();
        }}
      >
        Reset
      </button>
    </div>
  );
}
`,
  },
  {
    name: 'shadow-dsd-scaffolder',
    tag: 'oe-shadow-dsd-scaffolder',
    root: 'shadow',
    file: 'app/components/shadow-dsd-scaffolder.tsx',
    factory: 'createDirectShadowClientLean',
    requiredModules: [`${RUNTIME_DIR}/generated-element/direct-leaf-driver.ts`],
    forbiddenModules: [
      `${RUNTIME_DIR}/runtime/each-reconcile.ts`,
      `${RUNTIME_DIR}/runtime/context.ts`,
      `${RUNTIME_DIR}/generated-element/context.ts`,
      `${RUNTIME_DIR}/generated-element/form.ts`,
      `${RUNTIME_DIR}/generated-element/shell-internals.ts`,
      `${RUNTIME_DIR}/generated-element/shell-class.ts`,
      `${RUNTIME_DIR}/generated-element/direct-styles.ts`,
      'packages/element/src/open-element-theme.ts',
      'packages/element/src/open-element-styles.ts',
      `${RUNTIME_DIR}/style-link-tags.ts`,
    ],
    source: `import { computed, signal } from '@openelement/element';

export const openElement = {
  hydrate: 'load',
  root: 'shadow',
};

export default function ShadowDsdScaffolder() {
  const name = signal('my-app');
  const valid = computed(() => /^[a-z0-9][a-z0-9._-]{0,39}$/.test(name.value));
  return (
    <div>
      <input
        onInput={(event) => {
          name.value = (event.target as HTMLInputElement).value;
        }}
      />
      {valid.value ? null : <p role="alert">Invalid name</p>}
    </div>
  );
}
`,
  },
  {
    name: 'form-control',
    tag: 'oe-form-control',
    root: 'shadow',
    file: 'app/components/form-control.tsx',
    factory: 'createGeneratedElementClassWithFeatures',
    requiredModules: [
      `${RUNTIME_DIR}/generated-element/form.ts`,
      `${RUNTIME_DIR}/generated-element/shell-internals.ts`,
      `${RUNTIME_DIR}/generated-element/shell-scalar-properties.ts`,
    ],
    forbiddenModules: [
      `${RUNTIME_DIR}/runtime/each-reconcile.ts`,
      `${RUNTIME_DIR}/runtime/context.ts`,
      `${RUNTIME_DIR}/generated-element/context.ts`,
      `${RUNTIME_DIR}/generated-element/direct-styles.ts`,
      'packages/element/src/open-element-theme.ts',
    ],
    source: `import { signal } from '@openelement/element';

export const openElement = {
  hydrate: 'load',
  root: 'shadow',
  formAssociated: true,
  properties: {
    value: { default: '' },
    label: { default: 'Quantity' },
  },
};

export default function FormControl(props: { value: string; label: string }) {
  const step = signal(1);
  return (
    <section class="control">
      <label>{props.label}</label>
      <output>{props.value}</output>
      <button type="button" onClick={() => { step.value += 1; }}>Step {step.value}</button>
    </section>
  );
}
`,
  },
  {
    name: 'list-todo',
    tag: 'oe-list-todo',
    root: 'light',
    file: 'app/components/list-todo.tsx',
    factory: 'createDirectLightClient',
    requiredModules: [`${RUNTIME_DIR}/runtime/each-reconcile.ts`],
    forbiddenModules: [
      `${RUNTIME_DIR}/runtime/context.ts`,
      `${RUNTIME_DIR}/generated-element/context.ts`,
      `${RUNTIME_DIR}/generated-element/form.ts`,
      `${RUNTIME_DIR}/generated-element/shell-internals.ts`,
      `${RUNTIME_DIR}/generated-element/shell-class.ts`,
      `${RUNTIME_DIR}/generated-element/direct-styles.ts`,
      'packages/element/src/open-element-theme.ts',
      'packages/element/src/open-element-styles.ts',
    ],
    source: `import { signal } from '@openelement/element';

export const openElement = {
  hydrate: 'load',
  root: 'light',
};

interface Todo {
  id: number;
  text: string;
}

export default function ListTodo() {
  const todos = signal<Todo[]>([
    { id: 1, text: 'Read docs' },
    { id: 2, text: 'Build app' },
  ]);
  return (
    <section>
      <h2>Tasks</h2>
      <ul>
        {todos.value.map((todo) => (
          <li key={todo.id}>{todo.text}</li>
        ))}
      </ul>
      <button
        type="button"
        onClick={() => {
          const id = todos.value.length + 1;
          todos.value = [...todos.value, { id, text: 'Task ' + id }];
        }}
      >
        Add
      </button>
    </section>
  );
}
`,
  },
];

/**
 * Explicit per-fixture closure ceilings (gzip -9 bytes summed over the static
 * closure files). A regression fails the gate.
 */
export const BUDGET_CEILINGS: Readonly<Record<FixtureName, number>> = {
  'light-counter': 5900,
  'shadow-dsd-scaffolder': 6000,
  'form-control': 14100,
  'list-todo': 9100,
};

/** The one lazy chunk production islands load only after a recoverable mismatch. */
const CLAIM_RECOVERY_MODULE = `${RUNTIME_DIR}/generated-element/claim-recovery.ts`;

const ELEMENT_PACKAGE_EXCLUSIONS = [
  '/generated-element/claim-recovery.',
  '/generated-element/context.',
  '/generated-element/direct-shadow.',
  '/generated-element/direct-shadow-root.',
  '/generated-element/direct-driver.',
  '/generated-element/direct-common.',
  '/generated-element/claim-pass.',
  '/generated-element/direct-light.',
  '/generated-element/direct-projection.',
  '/generated-element/driver-ownership.',
  '/generated-element/direct-shadow-recipe.',
  '/generated-element/direct-light-recipe.',
  '/generated-element/direct-recipe.',
  '/generated-element/direct-scalar-shadow-root.',
  '/generated-element/direct-scalar-light.',
  '/compiled/first-error.',
  '/generated-element/direct-scalar-shadow.',
  '/generated-element/direct-styles.',
  '/generated-element/direct-sync.',
  '/runtime/dom-write-optional.',
  '/runtime/dom-write-ns.',
  '/runtime/claim-when-markers.',
  '/runtime/context.',
  '/internal/core/signal-context.',
  '/runtime/each-reconcile.',
] as const;

interface ChunkOutput {
  readonly fileName: string;
  readonly code: string;
  readonly map: SourceMapObject | null;
  readonly imports: readonly string[];
  readonly dynamicImports: readonly string[];
  readonly isEntry: boolean;
  readonly modules: Readonly<Record<string, { readonly renderedLength?: number }>>;
}

interface SourceMapObject {
  readonly sources: readonly (string | null)[];
  readonly mappings: string;
}

interface ChunkMeasurement {
  readonly fileName: string;
  readonly rawBytes: number;
  readonly gzipBytes: number;
  readonly isEntry: boolean;
  readonly modules: readonly string[];
}

interface ModuleContribution {
  readonly module: string;
  readonly rawBytes: number;
  /** Standalone gzip of this module's attributed slice (not additive). */
  readonly sliceGzipBytes: number;
  readonly share: number;
}

export interface FixtureMeasurement {
  readonly name: FixtureName;
  readonly tag: string;
  readonly factory: string;
  readonly closureRawBytes: number;
  readonly closureGzipBytes: number;
  readonly mergedGzipBytes: number;
  readonly chunks: readonly ChunkMeasurement[];
  readonly dynamicChunks: readonly ChunkMeasurement[];
  readonly staticModules: readonly string[];
  readonly modules: readonly ModuleContribution[];
  readonly violations: readonly string[];
  readonly withinBudget: boolean;
  readonly ceilingBytes: number;
}

function codeSplittingGroups(root: string) {
  return [
    {
      // Mirrors the Router client build's small bootstrap group.
      name(id: string) {
        if (
          id.includes('vite/preload-helper') ||
          id.includes('/runtime/pre-upgrade-replay-hook.')
        ) {
          return 'element-bootstrap';
        }
        return null;
      },
      priority: 110,
    },
    {
      name(id: string) {
        return id.includes('/runtime/claim-pass.') ? 'element-claim-pass' : null;
      },
      priority: 42,
    },
    {
      // Mirrors the Router build's shared element-runtime group, including its
      // deliberate per-feature exclusions (those modules stay with the island
      // or in their own dynamic chunk).
      name(id: string) {
        if (id.startsWith(root)) return null;
        if (ELEMENT_PACKAGE_EXCLUSIONS.some((part) => id.includes(part))) return null;
        return id.includes('/packages/element/src/') ? 'element-runtime' : null;
      },
      priority: 41,
    },
    {
      name(id: string) {
        if (id.startsWith(root)) return null;
        return /\/(?:packages|@openelement)\/protocol\/src\/(?:errors|forbidden-sinks|framework|island|part-program)\./.test(
          id,
        )
          ? 'shared-contracts'
          : null;
      },
      priority: 40,
    },
  ];
}

function decodeVlq(input: string): number[] {
  const out: number[] = [];
  let value = 0;
  let shift = 0;
  for (let index = 0; index < input.length; index += 1) {
    const code = input.charCodeAt(index);
    const digit =
      code >= 65 && code <= 90
        ? code - 65
        : code >= 97 && code <= 122
          ? code - 97 + 26
          : code >= 48 && code <= 57
            ? code - 48 + 52
            : code === 43
              ? 62
              : 63;
    value += (digit & 31) << shift;
    if ((digit & 32) !== 0) {
      shift += 5;
      continue;
    }
    const negative = (value & 1) === 1;
    value >>= 1;
    out.push(negative ? -value : value);
    value = 0;
    shift = 0;
  }
  return out;
}

function normalizeModuleId(id: string, root: string, repoRoot: string): string {
  if (id.startsWith('\0')) return id.slice(1);
  const absolute = id.startsWith('/') ? id : resolve(root, id);
  const relativeToRepo = relative(repoRoot, absolute).split('\\').join('/');
  return relativeToRepo;
}

function moduleLabel(id: string): string {
  if (id.includes('/node_modules/')) {
    return `node_modules/${id.split('/node_modules/').pop()!.split('/').slice(0, 2).join('/')}`;
  }
  return id;
}

/**
 * Attribute minified bytes to original modules using the emitted source map.
 * The method follows the standard "a mapped segment owns generated text until
 * the next segment" rule; injected unmapped text is reported as `(unmapped)`.
 * Chunk totals are always exact from the emitted chunk text — the attribution
 * is for diagnosis, not the gate total.
 */
function attributeChunk(
  chunk: ChunkOutput,
  root: string,
  repoRoot: string,
): Map<string, { raw: number; text: string }> {
  const result = new Map<string, { raw: number; text: string }>();
  const add = (module: string, text: string): void => {
    if (text.length === 0) return;
    let entry = result.get(module);
    if (entry === undefined) {
      entry = { raw: 0, text: '' };
      result.set(module, entry);
    }
    entry.raw += text.length;
    entry.text += text;
  };
  if (chunk.map === null) {
    add('(unmapped)', chunk.code);
    return result;
  }
  const lines = chunk.code.split('\n');
  const mapLines = chunk.map.mappings.split(';');
  const chunkPath = join(root, chunk.fileName);
  let sourceIndex = 0;
  for (let lineNumber = 0; lineNumber < lines.length; lineNumber += 1) {
    const line = lines[lineNumber] ?? '';
    const segments = (mapLines[lineNumber] ?? '').split(',').filter((segment) => segment !== '');
    const spans: Array<{ column: number; source: number | null }> = [];
    let generatedColumn = 0;
    for (const segment of segments) {
      const fields = decodeVlq(segment);
      if (fields.length === 0) continue;
      generatedColumn += fields[0]!;
      if (fields.length >= 4) {
        sourceIndex += fields[1]!;
        spans.push({ column: generatedColumn, source: sourceIndex });
      } else {
        spans.push({ column: generatedColumn, source: null });
      }
    }
    if (spans.length === 0) {
      add('(unmapped)', line);
      continue;
    }
    if (spans[0]!.column > 0) add('(unmapped)', line.slice(0, spans[0]!.column));
    for (let index = 0; index < spans.length; index += 1) {
      const start = spans[index]!.column;
      const end = index + 1 < spans.length ? spans[index + 1]!.column : line.length;
      if (end <= start) continue;
      const source = spans[index]!.source;
      const sourceName = source === null ? null : chunk.map.sources[source];
      if (sourceName === null || sourceName === undefined) {
        add('(unmapped)', line.slice(start, end));
        continue;
      }
      const absolute = resolve(dirname(chunkPath), sourceName);
      const moduleId = relative(repoRoot, absolute).split('\\').join('/');
      add(moduleLabel(moduleId), line.slice(start, end));
    }
  }
  return result;
}

/** Measure one fixture from its source string. */
export async function measureFixture(
  fixture: IslandFixture,
  repoRoot: string,
  temporaryRoot: string,
): Promise<FixtureMeasurement> {
  const compiled = compileGeneratedElementCrossModuleIfAdmitted(fixture.source, fixture.file, {
    site: { tag: fixture.tag, root: fixture.root },
    componentModules: null,
    clientBundle: true,
  });
  if (compiled === null) {
    throw new Error(`island budget: fixture ${fixture.name} was not admitted`);
  }
  if (!compiled.code.includes(fixture.factory)) {
    throw new Error(
      `island budget: fixture ${fixture.name} expected factory ${fixture.factory} in compiled module`,
    );
  }
  const root = join(temporaryRoot, fixture.name);
  mkdirSync(join(root, 'app/components'), { recursive: true });
  const islandFile = join(root, fixture.file.replace(/\.tsx$/, '.js'));
  writeFileSync(islandFile, compiled.code);

  const result = await build({
    configFile: false,
    root,
    logLevel: 'silent',
    define: { OE_RUNTIME_MESSAGES: 'false', OE_RUNTIME_PROBE: 'false' },
    build: {
      write: false,
      minify: 'oxc',
      sourcemap: 'hidden',
      rollupOptions: {
        transform: { define: { OE_DOCUMENT_CLIENT_BUILD: 'true' } },
        input: { [fixture.name]: islandFile },
        output: {
          format: 'esm',
          entryFileNames: 'islands/[name]-[hash].js',
          chunkFileNames: 'islands/[name]-[hash].js',
          codeSplitting: { groups: codeSplittingGroups(root) },
        },
      },
    },
  });
  const built = (Array.isArray(result) ? result[0] : result) as
    | { output?: readonly unknown[] }
    | undefined;
  const output = built?.output;
  if (!Array.isArray(output)) {
    throw new Error(`island budget: fixture ${fixture.name} produced no build output`);
  }
  const chunks: ChunkOutput[] = [];
  for (const item of output) {
    const raw = item as {
      type?: string;
      fileName?: string;
      code?: string;
      map?: SourceMapObject | null;
      imports?: readonly string[];
      dynamicImports?: readonly string[];
      isEntry?: boolean;
      modules?: Readonly<Record<string, { renderedLength?: number }>>;
    };
    if (raw.type !== 'chunk' || typeof raw.fileName !== 'string' || typeof raw.code !== 'string') {
      continue;
    }
    chunks.push({
      fileName: raw.fileName,
      code: raw.code,
      map: raw.map ?? null,
      imports: raw.imports ?? [],
      dynamicImports: raw.dynamicImports ?? [],
      isEntry: raw.isEntry === true,
      modules: raw.modules ?? {},
    });
  }
  const byFile = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
  const entry = chunks.find((chunk) => chunk.isEntry);
  if (entry === undefined) {
    throw new Error(`island budget: fixture ${fixture.name} produced no entry chunk`);
  }
  const staticFiles = new Set<string>();
  const queue = [entry.fileName];
  while (queue.length > 0) {
    const current = queue.pop()!;
    if (staticFiles.has(current)) continue;
    staticFiles.add(current);
    for (const imported of byFile.get(current)?.imports ?? []) queue.push(imported);
  }
  const closureChunks = [...staticFiles]
    .sort()
    .map((fileName) => byFile.get(fileName)!)
    .filter((chunk) => chunk !== undefined);
  const dynamicChunks = chunks.filter((chunk) => !staticFiles.has(chunk.fileName));

  const measuredChunks: ChunkMeasurement[] = closureChunks.map((chunk) => ({
    fileName: chunk.fileName,
    rawBytes: Buffer.byteLength(chunk.code, 'utf8'),
    gzipBytes: gzipSync(chunk.code, { level: 9 }).length,
    isEntry: chunk.isEntry,
    modules: Object.keys(chunk.modules)
      .map((id) => normalizeModuleId(id, root, repoRoot))
      .sort(),
  }));
  const closureRawBytes = measuredChunks.reduce((total, chunk) => total + chunk.rawBytes, 0);
  const closureGzipBytes = measuredChunks.reduce((total, chunk) => total + chunk.gzipBytes, 0);
  const mergedGzipBytes = gzipSync(closureChunks.map((chunk) => chunk.code).join(''), {
    level: 9,
  }).length;
  const dynamicMeasured: ChunkMeasurement[] = dynamicChunks.map((chunk) => ({
    fileName: chunk.fileName,
    rawBytes: Buffer.byteLength(chunk.code, 'utf8'),
    gzipBytes: gzipSync(chunk.code, { level: 9 }).length,
    isEntry: chunk.isEntry,
    modules: Object.keys(chunk.modules)
      .map((id) => normalizeModuleId(id, root, repoRoot))
      .sort(),
  }));

  const attribution = new Map<string, { raw: number; text: string }>();
  for (const chunk of closureChunks) {
    for (const [module, contribution] of attributeChunk(chunk, root, repoRoot)) {
      const entryValue = attribution.get(module);
      if (entryValue === undefined) attribution.set(module, { ...contribution });
      else {
        entryValue.raw += contribution.raw;
        entryValue.text += contribution.text;
      }
    }
  }
  const modules: ModuleContribution[] = [...attribution.entries()]
    .map(([module, contribution]) => ({
      module,
      rawBytes: contribution.raw,
      sliceGzipBytes: gzipSync(contribution.text, { level: 9 }).length,
      share: closureRawBytes === 0 ? 0 : contribution.raw / closureRawBytes,
    }))
    .sort(
      (left, right) => right.rawBytes - left.rawBytes || left.module.localeCompare(right.module),
    );

  const staticModules = [...new Set(measuredChunks.flatMap((chunk) => chunk.modules))].sort();
  const violations: string[] = [];
  for (const required of fixture.requiredModules) {
    if (!staticModules.includes(required)) {
      violations.push(`${fixture.name}: required module missing from static closure: ${required}`);
    }
  }
  for (const forbidden of fixture.forbiddenModules) {
    if (staticModules.includes(forbidden)) {
      violations.push(`${fixture.name}: forbidden module entered the static closure: ${forbidden}`);
    }
  }
  if (staticModules.includes(CLAIM_RECOVERY_MODULE)) {
    violations.push(
      `${fixture.name}: claim-recovery must stay in its lazy chunk, not the static closure`,
    );
  }
  const dynamicModules = new Set(dynamicMeasured.flatMap((chunk) => chunk.modules));
  if (!dynamicModules.has(CLAIM_RECOVERY_MODULE)) {
    violations.push(`${fixture.name}: claim-recovery lazy chunk was not emitted`);
  }
  const ceilingBytes = BUDGET_CEILINGS[fixture.name];
  const withinBudget = closureGzipBytes <= ceilingBytes;
  if (!withinBudget) {
    violations.push(
      `${fixture.name}: closure ${closureGzipBytes} B gzip exceeds ceiling ${ceilingBytes} B by ${
        closureGzipBytes - ceilingBytes
      } B`,
    );
  }
  return {
    name: fixture.name,
    tag: fixture.tag,
    factory: fixture.factory,
    closureRawBytes,
    closureGzipBytes,
    mergedGzipBytes,
    chunks: measuredChunks,
    dynamicChunks: dynamicMeasured,
    staticModules,
    modules,
    violations,
    withinBudget,
    ceilingBytes,
  };
}

export interface IslandBudgetReport {
  readonly schema: 1;
  readonly kind: 'island-budget';
  readonly protocol: {
    readonly bundler: string;
    readonly minify: 'oxc';
    readonly defines: Readonly<Record<string, string>>;
    readonly transformDefines: Readonly<Record<string, string>>;
    readonly closureMetric: 'sum of per-file gzip -9 over entry + static imports';
  };
  readonly fixtures: readonly FixtureMeasurement[];
  readonly ok: boolean;
}

/** Run all four fixture builds and return the report. */
export async function measureIslandBudgets(repoRoot = process.cwd()): Promise<IslandBudgetReport> {
  const viteVersion = JSON.parse(
    readFileSync(join(repoRoot, 'node_modules/vite/package.json'), 'utf8'),
  ).version as string;
  const temporaryRoot = mkdtempSync(join(repoRoot, 'tools/repo/.island-budget-'));
  try {
    const fixtures: FixtureMeasurement[] = [];
    for (const fixture of ISLAND_FIXTURES) {
      fixtures.push(await measureFixture(fixture, repoRoot, temporaryRoot));
    }
    return {
      schema: 1,
      kind: 'island-budget',
      protocol: {
        bundler: `vite@${viteVersion} (rolldown)`,
        minify: 'oxc',
        defines: { OE_RUNTIME_MESSAGES: 'false', OE_RUNTIME_PROBE: 'false' },
        transformDefines: { OE_DOCUMENT_CLIENT_BUILD: 'true' },
        closureMetric: 'sum of per-file gzip -9 over entry + static imports',
      },
      fixtures,
      ok: fixtures.every((fixture) => fixture.violations.length === 0),
    };
  } finally {
    rmSync(temporaryRoot, { recursive: true, force: true });
  }
}

function formatKiB(bytes: number): string {
  return `${(bytes / 1024).toFixed(2)} KiB`;
}

function printBreakdown(report: IslandBudgetReport): void {
  const lines: string[] = [];
  for (const fixture of report.fixtures) {
    lines.push(
      `${fixture.name} (${fixture.tag}) closure raw=${fixture.closureRawBytes} B gzip=${fixture.closureGzipBytes} B mergedGzip=${fixture.mergedGzipBytes} B ceiling=${fixture.ceilingBytes} B`,
    );
    for (const chunk of fixture.chunks) {
      lines.push(
        `  chunk ${chunk.fileName}: raw=${chunk.rawBytes} gzip=${chunk.gzipBytes} modules=${chunk.modules.length}`,
      );
    }
    for (const chunk of fixture.dynamicChunks) {
      lines.push(
        `  lazy  ${chunk.fileName}: raw=${chunk.rawBytes} gzip=${chunk.gzipBytes} modules=${chunk.modules.length}`,
      );
    }
    for (const entry of fixture.modules) {
      lines.push(
        `  ${String(entry.rawBytes).padStart(6)} B ${(entry.share * 100).toFixed(1).padStart(5)}% sliceGzip=${String(entry.sliceGzipBytes).padStart(5)} ${entry.module}`,
      );
    }
    for (const violation of fixture.violations) lines.push(`  FAIL ${violation}`);
  }
  process.stdout.write(`${lines.join('\n')}\n`);
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const report = await measureIslandBudgets(repoRoot);
  const reportPath = reportPathArg(argv);
  if (reportPath !== undefined) {
    writeFileSync(resolve(reportPath), `${JSON.stringify(report, null, 2)}\n`);
  }
  if (argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    process.exitCode = report.ok ? 0 : 1;
    return;
  }
  if (argv.includes('--breakdown')) {
    printBreakdown(report);
    process.exitCode = report.ok ? 0 : 1;
    return;
  }
  if (!report.ok) {
    for (const fixture of report.fixtures) {
      for (const violation of fixture.violations)
        process.stderr.write(`island-budget: ${violation}\n`);
    }
    process.exitCode = 1;
    return;
  }
  const summary = report.fixtures
    .map(
      (fixture) =>
        `${fixture.name}=${fixture.closureGzipBytes} B gzip (${formatKiB(fixture.closureGzipBytes)}, ceiling ${fixture.ceilingBytes} B)`,
    )
    .join('; ');
  emitSummary(`Island budget OK: ${summary}.`);
}

if (isMainModule(import.meta)) await main();
