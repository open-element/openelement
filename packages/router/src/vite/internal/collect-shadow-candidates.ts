/**
 * Shadow candidate collection (alpha15 S lane; defect C ownership).
 *
 * A component's statically admitted class candidates are a COMPILER fact: the
 * lowering collects the tokens, and the host build forwards them to the
 * official Tailwind compiler as explicit candidates. This module is the one
 * home for "a module's source → its registry facts", shared by both writers —
 * the dev channel (a changed file is re-registered directly, because the SSR
 * graph may not have re-transformed it yet) and the client build's
 * resolver-driven discovery pass (which compiles every module the server
 * renders and registers the same way).
 *
 * There is no second parser here and no class grammar of our own. The lanes are
 * tried in the order the transform tries them, because each lane's admission is
 * its own: a generated island is admitted by its island declaration, a page or
 * layout by the server function frontend, a shipped package by its embedded
 * artifact facts. A module the classifier cannot place registers its absence.
 *
 * A module that fails to compile is skipped by design: this pass only feeds the
 * component stylesheet's candidate set, and the authoritative compile (the SSR
 * pass, which transforms every module) is the one that reports its diagnostics
 * and fails the build. Skipping is therefore never a silent acceptance of
 * broken source.
 *
 * Every registration is AUTHORITATIVE for its module, including "none" — an
 * emptied module drops its previous facts (defect C) — and every write goes
 * into the CALLER'S registry, so no two builds share facts.
 */

import { createRequire } from 'node:module';
import {
  type ClassCandidateRegistry,
  compiledArtifactClassCandidates,
  type GeneratedComponentModuleResolver,
  prepareServerComponentImports,
  stableModuleId,
} from '@openelement/compiler';
import { join, resolve } from 'pathe';
import {
  readComponentDeclaration,
  sidecarSourceFile,
  type ComponentDeclaration,
} from './component-declaration.ts';
import { islandStyleDeclarationFor } from './island-style-declarations.ts';
import {
  createServerComponentSourceResolver,
  resolveViteServerComponentSource,
} from './server-component-host.ts';
import type { ModuleWalkResolver } from './module-graph-walk.ts';
import { sourceCompiler, type CompilerProject } from './compiler-project.ts';
import type { ModuleScanSources } from './scan-module-sources.ts';
import { readScannedSource } from './scan-pass.ts';

/** One module the collection pass should compile. */
export interface CandidateModule {
  /**
   * Project-relative POSIX path of the module source — or, with
   * `resolve: true`, a bare package specifier the pass resolves from the app
   * root (the packed/linked component-library case).
   */
  readonly path: string;
  /** Resolve `path` as a package specifier from the app root. */
  readonly resolve?: boolean;
  /**
   * The caller's convention-derived tag, when the caller knows it (an island's
   * path tag).
   *
   * It is only the declaration reader's FALLBACK identity: a generated island
   * carries no `tag` in its sidecar (its tag comes from its path), so without
   * this the reader answers `absent` for the module, it falls through to the
   * server function lane, and a SHADOW island with TSX-only utilities registers
   * its tokens as LIGHT facts — the wrong sheet (F16). A page-local component
   * pins its own tag and needs no fallback; omitting the field keeps every
   * existing caller's behaviour byte-identical.
   */
  readonly tag?: string;
}

export interface CollectShadowCandidatesOptions {
  /** Project root; module paths resolve against it. */
  readonly root: string;
  /** The modules to compile, in any order (registration is per module). */
  readonly modules: readonly CandidateModule[];
  /** The owner's registry — never a shared one. */
  readonly candidates: ClassCandidateRegistry;
  /**
   * The admitted static component tags (alpha15 server lane): a server
   * function component module compiles through the lane so its LIGHT class
   * candidates register exactly like a generated component's. Omitted: the lane
   * still compiles (with no `__ssr`-routed nested hosts).
   */
  readonly serverComponentTags?: readonly string[];
  readonly viteResolver?: ModuleWalkResolver | undefined;
  readonly project?: CompilerProject | undefined;
  readonly workspaceRoot?: string | undefined;
  readonly componentModules?: GeneratedComponentModuleResolver | undefined;
  /**
   * The pass-scoped scan sources of the pass that owns this collection (DUP-02):
   * the dev `buildStart` pass already read every listed module while scanning
   * routes/islands/components, so the compile below takes the SAME bytes from
   * that memo instead of reading each module again. Absent: direct reads.
   */
  readonly sources?: ModuleScanSources | undefined;
  readonly styleContext?: object;
}

/**
 * Register a SHIPPED (already compiled) module's candidates: proven at pack
 * time and travelling in the module (S5-B), so the packed form is admitted
 * exactly like the authored one — no second parser over the shipped markup. A
 * module that carries none registers its absence.
 */
export function registerArtifactCandidates(
  source: string,
  file: string,
  candidates: ClassCandidateRegistry,
): boolean {
  const recovered = compiledArtifactClassCandidates(source, file);
  candidates.register(file, recovered ?? [], { shadow: true });
  return recovered !== undefined;
}

/** Prefer the scanned tag and root, falling back to the source sidecar for unstyled islands. */
function generatedCandidateSite(
  file: string,
  source: string,
  fallbackTag: string | undefined,
  sources: ModuleScanSources | undefined,
  styleContext?: object,
): Pick<ComponentDeclaration, 'tag' | 'root'> | undefined {
  const scanned =
    styleContext === undefined ? undefined : islandStyleDeclarationFor(styleContext, file);
  if (scanned !== undefined) return { tag: scanned.tagName, root: scanned.root };
  const reading = readComponentDeclaration(
    source,
    fallbackTag,
    sidecarSourceFile(source, file, sources),
  );
  return reading.kind === 'declared' ? reading.declaration : undefined;
}

/**
 * Compile every listed module and register its admitted class candidates in the
 * caller's registry. Returns how many modules contributed candidates
 * (diagnostics for the pass's own module set are the SSR pass's to report).
 */
export async function collectShadowClassCandidates(
  options: CollectShadowCandidatesOptions,
): Promise<number> {
  let contributed = 0;
  const project = options.project;
  const compiler = project ?? sourceCompiler;
  const seen = new Set<string>();
  for (const entry of options.modules) {
    let file: string;
    if (entry.resolve === true) {
      try {
        file = createRequire(join(options.root, 'package.json')).resolve(entry.path);
      } catch {
        // The authoritative compile reports an unresolvable specifier.
        continue;
      }
    } else {
      file = resolve(options.root, entry.path);
    }
    if (seen.has(file)) continue;
    seen.add(file);
    let source: string | undefined;
    try {
      source = await readScannedSource(options.sources, file);
    } catch {
      // An unreadable module is skipped like a module this pass cannot compile:
      // the authoritative transform reports its diagnostics.
      continue;
    }
    if (source === undefined) continue;
    // No local "is this a component?" prefilter: each lane below carries its own
    // admission, and a hand-written spelling test here is how this pass once
    // grew a second, wrong copy of the `@element(` gate. A config-declared
    // module list is small enough to pay one admission attempt per module.
    //
    // Try generated islands first so the server component lane does not
    // register a shadow island's tokens in the light sheet (P-1, F16).
    const moduleId =
      project === undefined ? file : stableModuleId(file, options.root, options.workspaceRoot);
    const site = generatedCandidateSite(
      file,
      source,
      entry.tag,
      options.sources,
      options.styleContext,
    );
    if (site?.tag !== undefined) {
      let generated: ReturnType<typeof compiler.compileGeneratedElement>;
      try {
        generated = compiler.compileGeneratedElement(source, moduleId, file, {
          site: { tag: site.tag },
          componentModules: project === undefined ? null : (options.componentModules ?? null),
        });
      } catch {
        // The authoritative compile reports diagnostics; see the module header.
        continue;
      }
      if (generated !== null) {
        options.candidates.register(file, generated.classCandidates, {
          shadow: site.root === 'shadow',
        });
        if (generated.classCandidates.length > 0) contributed += 1;
        continue;
      }
    }
    // The server function component lane (alpha15): a route module carrying
    // an exported JSX-returning function. Its classes are LIGHT facts (no
    // element class, no shadow root) — the same registry, the same
    // authoritative registration.
    let serverCompiled: ReturnType<typeof compiler.compileServerComponent>;
    try {
      const resolver = options.viteResolver;
      const resolveModule =
        resolver === undefined
          ? (specifier: string) =>
              createServerComponentSourceResolver({ root: options.root })(specifier, file) ??
              undefined
          : await prepareServerComponentImports(source, file, (specifier) =>
              resolveViteServerComponentSource(specifier, (target) =>
                resolver.resolve(target, file),
              ),
            );
      const serverOptions = {
        ...(resolveModule === undefined ? {} : { resolveModule }),
        ...(options.serverComponentTags === undefined
          ? {}
          : { compiledTags: options.serverComponentTags }),
      };
      serverCompiled = compiler.compileServerComponent(source, moduleId, file, serverOptions);
    } catch {
      // The authoritative compile reports diagnostics; see the module header.
      continue;
    }
    if (serverCompiled !== null) {
      const tokens = serverCompiled.classCandidates ?? [];
      options.candidates.register(file, tokens, { shadow: false });
      if (tokens.length > 0) contributed += 1;
      continue;
    }
    if (registerArtifactCandidates(source, file, options.candidates)) contributed += 1;
  }
  return contributed;
}
