/**
 * check-island-budget.ts — frozen production island closure measurement and
 * gzip-9 budget gate.
 *
 * Compiles four canonical Beta 4 TSX fixtures through the clean-slate
 * `@openelement/compiler`, bundles each one with Vite/Rolldown in production
 * mode (`minify: 'oxc'`), and measures the static closure (entry chunk plus
 * static imports) with per-chunk `gzip -9` bytes summed the same way the
 * Router build ledger measures an island closure. Merged gzip of the
 * concatenated closure is reported alongside for context.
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
import { compileComponent } from '@openelement/compiler';
import { emitSummary, reportPathArg } from './checker-io.ts';
import { isMainModule } from '../lib/is-main-module.ts';

export type FixtureName = 'light-counter' | 'shadow-dsd-scaffolder' | 'form-control' | 'list-todo';

export interface IslandFixture {
  readonly name: FixtureName;
  readonly tag: string;
  readonly root: 'light' | 'shadow';
  readonly file: string;
  readonly source: string;
  /** Runtime modules that must contribute to the static closure. */
  readonly requiredModules: readonly string[];
  /** Feature modules that must not enter the static closure. */
  readonly forbiddenModules: readonly string[];
}

const RUNTIME_DIR = 'packages/element/src/runtime';
const COMMON_FORBIDDEN = [
  `${RUNTIME_DIR}/context.ts`,
  `${RUNTIME_DIR}/form.ts`,
  'packages/element/src/define-element.ts',
];

/** The four canonical clean-slate island shapes. Keep them deterministic. */
export const ISLAND_FIXTURES: readonly IslandFixture[] = [
  {
    name: 'light-counter',
    tag: 'oe-light-counter',
    root: 'light',
    file: 'app/components/light-counter.tsx',
    requiredModules: [`${RUNTIME_DIR}/host.ts`, `${RUNTIME_DIR}/dom.ts`],
    forbiddenModules: [...COMMON_FORBIDDEN, `${RUNTIME_DIR}/control.ts`],
    source: `import { ref, signal } from '@openelement/element';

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
    requiredModules: [
      `${RUNTIME_DIR}/host.ts`,
      `${RUNTIME_DIR}/dom.ts`,
      `${RUNTIME_DIR}/control.ts`,
    ],
    forbiddenModules: [...COMMON_FORBIDDEN],
    source: `import { computed, signal } from '@openelement/element';

export default function ShadowDsdScaffolder() {
  const name = signal('my-app');
  const valid = computed(() => /^[a-z0-9][a-z0-9._-]{0,39}$/.test(name.value));
  return (
    <template shadowrootmode="open">
      <div>
        <input
          onInput={(event) => {
            name.value = (event.target as HTMLInputElement).value;
          }}
        />
        {valid.value ? null : <p role="alert">Invalid name</p>}
      </div>
    </template>
  );
}
`,
  },
  {
    name: 'form-control',
    tag: 'oe-form-control',
    root: 'shadow',
    file: 'app/components/form-control.tsx',
    requiredModules: [`${RUNTIME_DIR}/host.ts`, `${RUNTIME_DIR}/form.ts`],
    forbiddenModules: [
      'packages/element/src/define-element.ts',
      `${RUNTIME_DIR}/context.ts`,
      `${RUNTIME_DIR}/control.ts`,
    ],
    source: `import { signal, useFormInternals } from '@openelement/element';

export default function FormControl(props: { value: string; label: string }) {
  const step = signal(1);
  const internals = useFormInternals();
  return (
    <template shadowrootmode="open">
      <section class="control">
        <label>{props.label}</label>
        <output>{props.value}</output>
        <button
          type="button"
          onClick={() => {
            step.value += 1;
            internals.setFormValue(String(step.value));
          }}
        >
          Step {step.value}
        </button>
      </section>
    </template>
  );
}
`,
  },
  {
    name: 'list-todo',
    tag: 'oe-list-todo',
    root: 'light',
    file: 'app/components/list-todo.tsx',
    requiredModules: [`${RUNTIME_DIR}/host.ts`, `${RUNTIME_DIR}/control.ts`],
    forbiddenModules: [...COMMON_FORBIDDEN],
    source: `import { signal } from '@openelement/element';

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
  'light-counter': 2750,
  'shadow-dsd-scaffolder': 3350,
  'form-control': 3500,
  'list-todo': 3750,
};

interface ChunkOutput {
  readonly fileName: string;
  readonly code: string;
  readonly imports: readonly string[];
  readonly dynamicImports: readonly string[];
  readonly isEntry: boolean;
  readonly modules: Readonly<Record<string, { readonly renderedLength?: number }>>;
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
  /** Standalone gzip of the authored source (diagnostic, not additive). */
  readonly sliceGzipBytes: number;
  readonly share: number;
}

export interface FixtureMeasurement {
  readonly name: FixtureName;
  readonly tag: string;
  readonly root: 'light' | 'shadow';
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

function normalizeModuleId(id: string, repoRoot: string): string {
  if (id.startsWith('\0')) return id.slice(1);
  const absolute = id.startsWith('/') ? id : resolve(repoRoot, id);
  return relative(repoRoot, absolute).split('\\').join('/');
}

/** Measure one fixture from its source string. */
export async function measureFixture(
  fixture: IslandFixture,
  repoRoot: string,
  temporaryRoot: string,
): Promise<FixtureMeasurement> {
  const compiled = compileComponent(fixture.source, { filePath: fixture.file });
  if (compiled.liveness !== 'live') {
    throw new Error(`island budget: fixture ${fixture.name} was not compiled as live`);
  }
  if (compiled.rootMode !== fixture.root) {
    throw new Error(
      `island budget: fixture ${fixture.name} root mode ${compiled.rootMode} != ${fixture.root}`,
    );
  }
  const root = join(temporaryRoot, fixture.name);
  mkdirSync(join(root, 'app/components'), { recursive: true });
  const islandFile = join(root, fixture.file.replace(/\.tsx$/, '.js'));
  writeFileSync(islandFile, compiled.clientCode);

  const result = await build({
    configFile: false,
    root,
    logLevel: 'silent',
    build: {
      write: false,
      minify: 'oxc',
      target: 'es2022',
      sourcemap: false,
      rollupOptions: {
        input: { [fixture.name]: islandFile },
        output: {
          format: 'esm',
          entryFileNames: 'islands/[name]-[hash].js',
          chunkFileNames: 'islands/[name]-[hash].js',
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
    .filter((chunk): chunk is ChunkOutput => chunk !== undefined);
  const dynamicChunks = chunks.filter((chunk) => !staticFiles.has(chunk.fileName));

  const measureChunk = (chunk: ChunkOutput): ChunkMeasurement => ({
    fileName: chunk.fileName,
    rawBytes: Buffer.byteLength(chunk.code, 'utf8'),
    gzipBytes: gzipSync(chunk.code, { level: 9 }).length,
    isEntry: chunk.isEntry,
    modules: Object.keys(chunk.modules)
      .map((id) => normalizeModuleId(id, repoRoot))
      .sort(),
  });
  const measuredChunks: ChunkMeasurement[] = closureChunks.map(measureChunk);
  const closureRawBytes = measuredChunks.reduce((total, chunk) => total + chunk.rawBytes, 0);
  const closureGzipBytes = measuredChunks.reduce((total, chunk) => total + chunk.gzipBytes, 0);
  const mergedGzipBytes = gzipSync(closureChunks.map((chunk) => chunk.code).join(''), {
    level: 9,
  }).length;
  const dynamicMeasured: ChunkMeasurement[] = dynamicChunks.map(measureChunk);

  const moduleMap = new Map<string, number>();
  for (const chunk of closureChunks) {
    for (const [id, info] of Object.entries(chunk.modules)) {
      const module = normalizeModuleId(id, repoRoot);
      moduleMap.set(module, (moduleMap.get(module) ?? 0) + (info.renderedLength ?? 0));
    }
  }
  const modules: ModuleContribution[] = [...moduleMap.entries()]
    .map(([module, rawBytes]) => {
      let sliceGzipBytes = 0;
      try {
        const absolute = module.startsWith('/') ? module : join(repoRoot, module);
        sliceGzipBytes = gzipSync(readFileSync(absolute), { level: 9 }).length;
      } catch {
        // module label (node_modules package) or virtual module
      }
      return {
        module,
        rawBytes,
        sliceGzipBytes,
        share: closureRawBytes === 0 ? 0 : rawBytes / closureRawBytes,
      };
    })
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
    root: fixture.root,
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
