/**
 * scan-pass.ts — the ONE pass-scoped source/parse memo (DUP-02).
 *
 * One scan pass — an `open:core` `buildStart`, a dev route/island rescan, the
 * dev `configureServer` startup package scan, or one client build — runs several
 * discovery stages over largely the same authored sources: the route scanner,
 * the island scanner, the foreign-tag scanner, the resolver-driven module-graph
 * walks (`walkModuleGraph`), the package-admission derivation, the recipe graph,
 * the dev class-candidate collection and the client build's server-rendered
 * style discovery (walk AND consumer loops). Each stage needs the SAME bytes of
 * the same module and, for the compiler, the same frozen semantic facts.
 *
 * Before this module every stage read the file for itself: a route module was
 * read by the route scan and again by each walk that seeded it, an island module
 * by the island scan and again by the foreign-tag scan, the client build's
 * style-discovery consumer re-read every module its walk had just read, and the
 * route scan's page-facts read parsed the text a second time. DUP-02 makes the
 * pass the unit of sharing:
 *
 *  - {@linkcode ScanPass.readSource} — ONE disk read per module per pass
 *    (including a memoized "not there" answer, so one pass sees one snapshot);
 *  - {@linkcode ScanPass.analyzeRouterModule} — the project's frozen graph
 *    facts, asked once per (file, source) per pass. This is NOT a second
 *    analyzer and NOT a second fact authority: the analyzer and its per-source
 *    AST/facts cache stay owned by the compiler project (DUP-01); the pass only
 *    records which files already asked, so N walkers in one pass cost one
 *    question;
 *  - {@linkcode ScanPass.sourceFile} — ONE TypeScript parse per (file, source,
 *    script kind) per pass for the syntax-only readers that cannot use the
 *    compiler's semantics (the `definePage(...)` argument read).
 *
 * LIFETIME (the failing mode this module exists to avoid): a pass memo is only
 * valid inside the pass that created it. It must never outlive the pass — a
 * dev rescan must observe edited bytes — and must never be shared between two
 * concurrent passes. The caller owns both ends: the hook creates one
 * {@linkcode createScanPass} per pass and drops the reference when the pass
 * returns. The per-plugin-instance `moduleScanSources` stays cache-free
 * (`scan-module-sources.ts`); a pass is built ON TOP of it, never beside it.
 *
 * The pass IS a {@linkcode ModuleScanSources}: every stage that already takes
 * `sources` accepts the pass unchanged, and `walkModuleGraph` reads through
 * `sources.readSource` when the caller supplied it. That is what makes the
 * sharing opt-in and impossible to forget at a walk call site: pass the pass
 * instead of the raw sources.
 *
 * {@linkcode ScanPass.stats} counts what the pass really did (cache misses, not
 * requests). It is the evidence the DUP-02 counting contract reads: for every
 * module the pass's ROUTED stages touch, one build pass performs one read and
 * one analysis, plus the syntax-only parses — never a multiple per stage.
 *
 * What is deliberately NOT routed through the read memo (each named in
 * `docs/architecture/seams.md` under "Compiler module facts → Router graph
 * discovery" as REMAINING): a module no other stage of the pass reads — the
 * page-module style declaration's `readFileSync` in
 * `static-component-scanner.ts` and the server-component lane's resolver reads
 * in `server-component-host.ts`; and syntax-only parses that the pass's
 * `sourceFile`/`analyzeRouterModule` memos already serve (the `definePage(...)`
 * argument and the recipe barrel/re-export parse), so those cost no extra disk
 * read. Those readers are counted by their own consumers, not by
 * {@linkcode ScanPassStats}; routing one of them through the pass later is a
 * one-line change to `readScannedSource`, never a second authority.
 */
import { readFile } from 'node:fs/promises';
import { resolve } from 'pathe';
import ts from 'typescript';
import type { ProjectModuleGraphFacts } from './compiler-project.ts';
import type { ModuleScanSources } from './scan-module-sources.ts';

/** What one pass actually performed (cache misses) versus served from the memo. */
export interface ScanPassStats {
  /** Disk reads performed (one per distinct module per pass on a clean pass). */
  reads: number;
  /** Analyzer invocations that reached the project's frozen-fact cache. */
  analyses: number;
  /** TypeScript parses performed for the syntax-only readers. */
  parses: number;
  /** Requests served from this pass's memo (reads, analyses and parses alike). */
  hits: number;
}

/** The not-found error codes a memoized read answers `undefined` for. */
const NOT_FOUND_CODES = new Set(['ENOENT', 'ENOTDIR']);

function isNotFound(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    NOT_FOUND_CODES.has((error as { code?: string }).code ?? '')
  );
}

/** The pass's read/analysis/parse memo, handed to every stage of one pass. */
export interface ScanPass extends ModuleScanSources {
  /** The counters this pass actually performed (cache misses); see the module note. */
  readonly stats: ScanPassStats;
  /**
   * Read one module's source, once per pass. Answer `undefined` when the path
   * does not exist (the miss is memoized, so the pass sees one snapshot);
   * real I/O failures propagate instead of being read as "empty module".
   */
  readSource(file: string): Promise<string | undefined>;
  /**
   * One TypeScript AST per (file, source, script kind) per pass. The default
   * kind is inferred from the file name, which is what a syntax-only reader
   * that does not care about `.ts`/`.tsx` ambiguity wants; a caller that needs
   * the TSX grammar passes it explicitly.
   */
  sourceFile(file: string, source: string, kind?: ts.ScriptKind): ts.SourceFile;
}

/** Create the memo one scan pass owns; discard it when the pass returns. */
export function createScanPass(base: ModuleScanSources): ScanPass {
  const stats: ScanPassStats = { reads: 0, analyses: 0, parses: 0, hits: 0 };
  const reads = new Map<string, Promise<string | undefined>>();
  const analyses = new Map<string, { source: string; facts: ProjectModuleGraphFacts }>();
  const asts = new Map<string, { source: string; kind: ts.ScriptKind; file: ts.SourceFile }>();

  const readSource = (file: string): Promise<string | undefined> => {
    const key = resolve(file);
    const memoized = reads.get(key);
    if (memoized !== undefined) {
      stats.hits += 1;
      return memoized;
    }
    stats.reads += 1;
    const pending = readFile(key, 'utf8').catch((error: unknown) => {
      if (isNotFound(error)) return undefined;
      // A transient I/O failure must not be memoized as a snapshot answer: the
      // next stage may succeed (a file being replaced under a watcher run).
      reads.delete(key);
      throw error;
    });
    reads.set(key, pending);
    return pending;
  };

  return {
    stats,
    readSource,
    analyzeRouterModule(source, file) {
      const key = resolve(file);
      const memoized = analyses.get(key);
      if (memoized !== undefined && memoized.source === source) {
        stats.hits += 1;
        return memoized.facts;
      }
      stats.analyses += 1;
      const facts = base.analyzeRouterModule(source, file);
      analyses.set(key, { source, facts });
      return facts;
    },
    sourceFile(file, source, kind = ts.ScriptKind.Unknown) {
      const key = `${resolve(file)}\u0000${kind}`;
      const memoized = asts.get(key);
      if (memoized !== undefined && memoized.source === source) {
        stats.hits += 1;
        return memoized.file;
      }
      stats.parses += 1;
      // `Unknown` is TypeScript's own "infer from the file name" spelling — the
      // same answer a plain `ts.createSourceFile(file, source, …)` gives.
      const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
      asts.set(key, { source, kind, file: parsed });
      return parsed;
    },
  };
}

/**
 * Read one scanned module through the pass when the caller holds one, else
 * straight from disk. The `undefined` answer means "the path does not exist";
 * callers decide whether that is a reported boundary (the walk's unreadable
 * diagnostic) or a normal absence.
 */
export async function readScannedSource(
  sources: ModuleScanSources | undefined,
  file: string,
): Promise<string | undefined> {
  if (sources?.readSource !== undefined) return await sources.readSource(file);
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if (isNotFound(error)) return undefined;
    throw error;
  }
}
