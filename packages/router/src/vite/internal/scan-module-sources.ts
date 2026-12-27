import { compiledElementPlugin } from '@openelement/compiler';
import { ROUTER_MODULE_VOCABULARY } from '@openelement/protocol/module-vocabulary';
import type ts from '@openelement/compiler/internal/typescript';
import {
  compilerProjectOf,
  type CompilerProject,
  type ProjectModuleGraphFacts,
} from './compiler-project.ts';

export interface ModuleScanSources {
  analyzeRouterModule(source: string, file: string): ProjectModuleGraphFacts;
  /**
   * The PASS-scoped read memo, when the caller owns a scan pass (DUP-02). The
   * per-plugin-instance sources this interface was introduced with carry no
   * read cache (their lifetime spans rescans, where a stale read is a bug);
   * `createScanPass` layers one on top for the lifetime of ONE pass, and the
   * resolver-driven walk reads through it when present. Absent means "read from
   * disk at every walker", the pre-DUP-02 behavior.
   */
  readSource?(file: string): Promise<string | undefined>;
  /**
   * The PASS-scoped syntax-only parse memo, when the caller owns a scan pass
   * (DUP-02): ONE TypeScript AST per (file, source, script kind) per pass for
   * readers that cannot use the compiler semantics (the page-definition
   * argument read). Absent means "parse for yourself".
   */
  sourceFile?(file: string, source: string, kind?: ts.ScriptKind): ts.SourceFile;
}

/**
 * Scan sources over the BUILD's compiler project — the same instance its
 * transform compiles in. The stable view there is one frozen object per (file,
 * source, vocabulary), so the per-scan-cycle identity contract is owned by that
 * ONE project cache — never by a cache of the scanner's own and never by a
 * module-level compiler instance (DUP-01).
 */
export function createModuleScanSources(project: CompilerProject): ModuleScanSources {
  return {
    analyzeRouterModule: (source, file) =>
      project.analyzeModuleForGraph(source, file, ROUTER_MODULE_VOCABULARY),
  };
}

/**
 * Scan sources for a DIRECT scan (CLI pre-flight, a unit harness): no build
 * compiler plugin exists to share a project with, so the returned object owns
 * its EXPLICIT project for its own lifetime. It is created on first analysis and
 * never shared: two direct scans hold two projects, and nothing about them is
 * process-global (DUP-01 retired the module-level `compiledElementPlugin()`
 * singleton that every scan used to read).
 */
export function createDirectScanSources(): ModuleScanSources {
  let project: CompilerProject | undefined;
  return {
    analyzeRouterModule: (source, file) => {
      project ??= compilerProjectOf(compiledElementPlugin());
      return project.analyzeModuleForGraph(source, file, ROUTER_MODULE_VOCABULARY);
    },
  };
}

/**
 * Scan sources for a host that MAY hold a compiler project: a build passes the
 * project its transform compiles in; a direct scan (CLI pre-flight, unit
 * harness) gets its own explicit project instead.
 */
export function scanSourcesForProject(project: CompilerProject | undefined): ModuleScanSources {
  return project === undefined ? createDirectScanSources() : createModuleScanSources(project);
}

/** The lifecycle owner a plugin instance's scan sources are attached to. */
export interface ScanSourceOwner {
  moduleScanSources?: ModuleScanSources;
}

/**
 * Read a plugin instance's scan sources. `createOpenPlugin` attaches the sources
 * of the compiler project it builds its transform on, so discovery and transform
 * share one project (DUP-01). Only a state harness that mounts no compiler
 * project falls back to an explicit direct-scan project — a build never does.
 */
export function scanSourcesOf(owner: ScanSourceOwner): ModuleScanSources {
  return (owner.moduleScanSources ??= createDirectScanSources());
}
