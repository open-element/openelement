/**
 * Generator data-dependency graph (audit S4-12).
 *
 * `workspace-tasks.ts` discovers which tasks are generators; discovery cannot
 * know that one generator READS another generator's output. Those data
 * dependencies are declared in ONE table here, next to the artifact each edge
 * exists for, and `generate:all` topologically orders the discovered
 * generators from this table. `planGeneratorWaves` no longer keeps a
 * hand-maintained "second wave" set beside a comment claiming there is no
 * list to keep — the edges are explicit and validated
 * (`validateGeneratorDependencies` fails closed on a stale, duplicated or
 * cyclic declaration).
 *
 * Each edge carries its own evidence (`reads`: prerequisite task id → artifact
 * markers), so a marker cannot be attributed to the wrong prerequisite on a
 * multi-edge generator. The declaration is guarded in TWO forms, because the
 * first form alone missed real edges (review S4-12 round 2): a marker is
 * matched against the dependent generator's ENTRY SCRIPT and its
 * relative-import closure (`readGeneratorSourceClosure`), since the artifact
 * read that places an ordering constraint often lives in a helper module (the
 * Site's content generators read `packages/ui/src/generated-manifest.json`
 * from `www/lib/content.ts`, not from their entry script). Second, any
 * generator whose import closure names another declared generator's FILE
 * artifact must declare that generator as a prerequisite
 * (`undeclaredGeneratorReads`), so a newly added read of a generated artifact
 * fails the guard instead of silently racing the writer in wave 1.
 *
 * A generator with no declared prerequisite runs in wave 1; a generator is
 * never skipped, only ordered.
 */
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import type { ScriptEntry } from './workspace-tasks.ts';

export interface GeneratorDependency {
  /** Dependent generator task id: `<workspace>#<generate:taskKey>`. */
  readonly task: string;
  /**
   * Generator task ids whose output the dependent reads, each mapped to the
   * artifact markers that prove the read. The markers must still appear in
   * the dependent generator's source closure; keys are the prerequisites, so
   * an edge and its evidence cannot drift apart.
   */
  readonly reads: Readonly<Record<string, readonly string[]>>;
}

export const GENERATOR_DEPENDENCIES: readonly GeneratorDependency[] = [
  {
    task: 'packages/ui#generate:ui-cem',
    reads: {
      'packages/ui#generate:ui-manifest': ['generated-manifest.json'],
    },
  },
  {
    task: 'www#generate:api-reference',
    reads: {
      'packages/ui#generate:ui-manifest': ['packages/ui/src/generated-manifest.json'],
    },
  },
  {
    // The Site's content loader resolves `{{UI_COMPONENT_COUNT}}` from the ui
    // manifest at module evaluation (www/lib/content.ts CONTENT_PLACEHOLDERS);
    // all three content generators import that loader, so all three read the
    // manifest before writing their outputs.
    task: 'www#generate:content',
    reads: {
      'packages/ui#generate:ui-manifest': ['packages/ui/src/generated-manifest.json'],
    },
  },
  {
    task: 'www#generate:article-routes',
    reads: {
      'packages/ui#generate:ui-manifest': ['packages/ui/src/generated-manifest.json'],
    },
  },
  {
    // nav reads the generated article route modules under `app/routes` (the
    // article-routes generator writes them) and, through the same content
    // loader, the ui manifest.
    task: 'www#generate:nav',
    reads: {
      'www#generate:article-routes': ['app/routes'],
      'packages/ui#generate:ui-manifest': ['packages/ui/src/generated-manifest.json'],
    },
  },
];

/** The `<workspace>#<task>` id generate-all orders and reports by. */
export function generatorTaskId(entry: Pick<ScriptEntry, 'workspace' | 'taskKey'>): string {
  return `${entry.workspace}#${entry.taskKey}`;
}

/** The prerequisite task ids declared for one generator. */
export function prerequisiteTasks(dependency: GeneratorDependency): string[] {
  return Object.keys(dependency.reads);
}

/**
 * Fail-closed declaration check against the discovered generator set.
 *
 * Findings (empty list = valid): a declared task that discovery does not
 * enroll (typo or retired generator), a prerequisite that is not enrolled, a
 * duplicate declaration, a self dependency, a cycle, or a declaration whose
 * task is missing from the provided entry set.
 */
export function validateGeneratorDependencies(
  entries: readonly ScriptEntry[],
  dependencies: readonly GeneratorDependency[] = GENERATOR_DEPENDENCIES,
): string[] {
  const findings: string[] = [];
  const known = new Set(entries.map(generatorTaskId));
  const declared = new Set<string>();
  for (const dependency of dependencies) {
    if (declared.has(dependency.task)) {
      findings.push(`${dependency.task}: declared more than once`);
      continue;
    }
    declared.add(dependency.task);
    if (!known.has(dependency.task)) {
      findings.push(
        `${dependency.task}: declared dependency for a generator discovery did not find`,
      );
    }
    for (const prerequisite of prerequisiteTasks(dependency)) {
      if (prerequisite === dependency.task) {
        findings.push(`${dependency.task}: depends on itself`);
      } else if (!known.has(prerequisite)) {
        findings.push(
          `${dependency.task}: prerequisite ${prerequisite} is not a discovered generator`,
        );
      }
    }
  }
  // Cycle detection over the declared edges (edges to undeclared tasks are
  // already findings; still, walk only declared-to-declared edges here).
  const edges = new Map<string, readonly string[]>(
    dependencies.map((dependency) => [
      dependency.task,
      prerequisiteTasks(dependency).filter(
        (prerequisite) => prerequisite !== dependency.task && declared.has(prerequisite),
      ),
    ]),
  );
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (task: string, trail: readonly string[]): void => {
    if (state.get(task) === 'done') return;
    if (state.get(task) === 'visiting') {
      findings.push(`generator dependency cycle: ${[...trail, task].join(' -> ')}`);
      return;
    }
    state.set(task, 'visiting');
    for (const prerequisite of edges.get(task) ?? []) visit(prerequisite, [...trail, task]);
    state.set(task, 'done');
  };
  for (const task of declared) visit(task, []);
  return findings;
}

/**
 * Order the discovered generators into waves: wave N+1 contains every
 * generator whose declared prerequisites all run in an earlier wave. The
 * relative order inside a wave is the caller's deterministic entry order, and
 * an EMPTY plan is returned as `[]` (never a phantom wave).
 */
export function planGeneratorWaves(
  entries: readonly ScriptEntry[],
  dependencies: readonly GeneratorDependency[] = GENERATOR_DEPENDENCIES,
): ScriptEntry[][] {
  const findings = validateGeneratorDependencies(entries, dependencies);
  if (findings.length > 0) {
    throw new Error(`generator dependency declaration is invalid:\n  ${findings.join('\n  ')}`);
  }
  const prerequisites = new Map<string, readonly string[]>(
    dependencies.map((dependency) => [dependency.task, prerequisiteTasks(dependency)]),
  );
  const depthMemo = new Map<string, number>();
  const depth = (entry: ScriptEntry): number => {
    const id = generatorTaskId(entry);
    const memo = depthMemo.get(id);
    if (memo !== undefined) return memo;
    const prerequisitesOfEntry = prerequisites.get(id) ?? [];
    const value =
      prerequisitesOfEntry.length === 0
        ? 0
        : 1 + Math.max(...prerequisitesOfEntry.map((prerequisite) => depthOf(prerequisite)));
    depthMemo.set(id, value);
    return value;
  };
  const byId = new Map(entries.map((entry) => [generatorTaskId(entry), entry]));
  const depthOf = (id: string): number => {
    const entry = byId.get(id);
    if (entry === undefined) {
      throw new Error(`generator dependency ${id} is not a discovered generator`);
    }
    return depth(entry);
  };
  const waves: ScriptEntry[][] = [];
  for (const entry of entries) {
    const wave = depth(entry);
    while (waves.length <= wave) waves.push([]);
    waves[wave]!.push(entry);
  }
  return waves.filter((wave) => wave.length > 0);
}

/** Resolve a discovered generator entry to the script file on disk. */
async function resolveGeneratorScriptPath(
  repoRoot: string,
  entry: ScriptEntry,
): Promise<string | undefined> {
  for (const candidate of [
    resolve(repoRoot, entry.script),
    resolve(repoRoot, entry.workspace, entry.script),
  ]) {
    try {
      await readFile(candidate, 'utf8');
      return candidate;
    } catch {
      // Try the other spelling.
    }
  }
  return undefined;
}

/**
 * Read the dependent generator's script source for the guard test. Script
 * paths are workspace-relative for package scripts, but the Site's scripts are
 * repo-relative (they route through `run-in.ts --root ..`); accept both.
 */
export async function readGeneratorScript(
  repoRoot: string,
  entry: ScriptEntry,
): Promise<string | undefined> {
  const path = await resolveGeneratorScriptPath(repoRoot, entry);
  if (path === undefined) return undefined;
  return await readFile(path, 'utf8');
}

/** Relative import spellings in generator/tool sources (static, dynamic, side-effect). */
const RELATIVE_IMPORT =
  /(?:\bfrom\s*|(?:\bimport|\brequire)\s*\(\s*|\bimport\s+)['"](\.[^'"]+)['"]/g;

/** Resolution spellings tried for an extensionless relative import. */
const IMPORT_EXTENSIONS = ['', '.ts', '.tsx', '.mts', '.js', '/index.ts', '/index.tsx'];

// Bound the walk: a generator's source closure is small (the largest is ~140
// files), and a pathological import graph must not turn the guard into a
// filesystem crawl. Exceeding the budget drops the rest of the closure; the
// walk is over-approximate by design (markers, not semantics).
const MAX_CLOSURE_FILES = 400;
const MAX_CLOSURE_DEPTH = 24;

async function readRelativeImportClosure(start: string): Promise<string[]> {
  const sources: string[] = [];
  const visited = new Set<string>([start]);
  const visit = async (file: string, depth: number): Promise<void> => {
    if (depth > MAX_CLOSURE_DEPTH || sources.length >= MAX_CLOSURE_FILES) return;
    let text: string;
    try {
      text = await readFile(file, 'utf8');
    } catch {
      return;
    }
    sources.push(text);
    const directory = dirname(file);
    for (const match of text.matchAll(RELATIVE_IMPORT)) {
      const specifier = match[1]!;
      let next: string | undefined;
      for (const extension of IMPORT_EXTENSIONS) {
        const candidate = resolve(directory, specifier + extension);
        if (visited.has(candidate)) break;
        try {
          await readFile(candidate, 'utf8');
          next = candidate;
          break;
        } catch {
          // Try the next spelling.
        }
      }
      if (next === undefined) continue;
      visited.add(next);
      await visit(next, depth + 1);
    }
  };
  await visit(start, 0);
  return sources;
}

/**
 * The dependent generator's source closure: its entry script plus every
 * relatively imported module, concatenated. A helper module may perform the
 * artifact read that creates the ordering constraint, so the declared-edge
 * guard must look here, not only at the entry script.
 */
export async function readGeneratorSourceClosure(
  repoRoot: string,
  entry: ScriptEntry,
): Promise<string | undefined> {
  const start = await resolveGeneratorScriptPath(repoRoot, entry);
  if (start === undefined) return undefined;
  return (await readRelativeImportClosure(start)).join('\n');
}

/** Markers that name a FILE artifact (a directory read is a scan target). */
function isFileArtifactMarker(marker: string): boolean {
  return /\.[a-z0-9]+$/.test(marker);
}

/**
 * Undeclared generator reads, proven from source closures.
 *
 * Every declared edge names the file artifact that proves it, so the
 * declaration itself is the artifact registry: a generator whose source
 * closure contains another generator's declared artifact must declare that
 * prerequisite. Finding one without the edge means the writer and the reader
 * would be planned into the same wave — exactly the race this table exists to
 * prevent. A directory marker (e.g. `app/routes`) is not scanned here because
 * a generator may legitimately name a source directory it does not read from
 * another generator's output.
 */
export async function undeclaredGeneratorReads(
  repoRoot: string,
  entries: readonly ScriptEntry[],
  dependencies: readonly GeneratorDependency[] = GENERATOR_DEPENDENCIES,
): Promise<string[]> {
  const declaredByTask = new Map(
    dependencies.map((dependency) => [dependency.task, new Set(prerequisiteTasks(dependency))]),
  );
  const providersByMarker = new Map<string, Set<string>>();
  for (const dependency of dependencies) {
    for (const [prerequisite, markers] of Object.entries(dependency.reads)) {
      for (const marker of markers) {
        if (!isFileArtifactMarker(marker)) continue;
        const providers = providersByMarker.get(marker) ?? new Set<string>();
        providers.add(prerequisite);
        providersByMarker.set(marker, providers);
      }
    }
  }
  const findings: string[] = [];
  // Every DISCOVERED generator is scanned, including one with no declaration at
  // all: the missing edge is exactly the case where a generator is absent from
  // the table, so iterating the table would make the guard vacuous for it.
  for (const entry of entries) {
    const task = generatorTaskId(entry);
    const source = await readGeneratorSourceClosure(repoRoot, entry);
    if (source === undefined) continue;
    const declared = declaredByTask.get(task) ?? new Set<string>();
    for (const [marker, providers] of providersByMarker) {
      if (!source.includes(marker)) continue;
      for (const provider of providers) {
        if (provider === task) continue;
        if (declared.has(provider)) continue;
        findings.push(
          `${task} reads ${provider}'s artifact marker '${marker}' but does not ` +
            `declare ${provider} as a prerequisite`,
        );
      }
    }
  }
  return findings;
}
