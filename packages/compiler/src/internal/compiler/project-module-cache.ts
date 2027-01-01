import ts from 'typescript';
import { anonymousDefaultFunction } from './semantic-core/function-frontend-support.ts';
import type { FunctionFrontendResult } from './semantic-core/function-model.ts';
import {
  analyzeModuleForGraph,
  type ModuleSemanticFacts,
  type ModuleVocabularyDescriptor,
} from './semantic-core/module-analysis.ts';
import { type ParsedModule, typescriptParser } from './semantic-core/parse-module.ts';
import type { PropsTypeModuleResolver } from './semantic-core/props-type.ts';
import type { GeneratedComponentModuleAnalysis } from './semantic-ir/generated-element/component-modules.ts';
import { toPosixModulePath } from './vite-module-path.ts';

/**
 * The ONE project-path canonical form: Vite's forward-slash spelling, and
 * case-folded on a case-insensitive file system. The cache keys and the
 * project resolver both compare paths in this form, so the rule lives here
 * with the cache that needs it instead of in each caller.
 */
export function canonicalPath(file: string): string {
  const path = toPosixModulePath(file);
  return ts.sys.useCaseSensitiveFileNames ? path : path.toLowerCase();
}

export interface ProjectTypeObservation {
  file(filename: string, missing: boolean): void;
  declarationScope(includes: (filename: string) => boolean): void;
}

export interface ModuleInput {
  readonly source: string;
  readonly id: string;
  readonly file: string;
  readonly root?: string;
  readonly toModuleId: (file: string) => string;
  readonly watch?: (file: string) => void;
  readonly observe?: ProjectTypeObservation;
}

export type ProjectModuleResolver = PropsTypeModuleResolver &
  Required<Pick<PropsTypeModuleResolver, 'projectMembers' | 'withProjectNode' | 'toModuleId'>>;

export interface CompilerModuleProject {
  readonly resolve: ProjectModuleResolver;
  source(id: string): string | undefined;
  parsed(): ParsedModule;
  frontend(
    admitDefault: boolean,
    compile: (parsed: ParsedModule) => FunctionFrontendResult,
  ): FunctionFrontendResult;
  componentAnalysis(
    analyze: () => GeneratedComponentModuleAnalysis | null,
  ): GeneratedComponentModuleAnalysis | null;
}

export interface CompilerTypeProjects {
  invalidate(file: string, event?: 'create' | 'delete' | 'update'): void;
  forModule(input: ModuleInput): CompilerModuleProject;
  readonly analyzeModuleForGraph: ProjectModuleCache['analyzeModuleForGraph'];
}

export const projectOwner: unique symbol = Symbol('openElement compiler project owner');

export interface CompilerProjectHandle {
  get(): CompilerTypeProjects;
  reset(): void;
  invalidate(file: string, event?: 'create' | 'delete' | 'update'): void;
  readonly capability: {
    readonly [projectOwner]: () => CompilerTypeProjects;
    adoptProjectFrom(other: unknown): boolean;
  };
}

export interface WatchedProjectFile {
  readonly file: string;
  readonly missing: boolean;
}

export interface RecordedDeclarationSource {
  readonly fileName: string;
  readonly text: string;
}

export interface RecordedTypeEffects {
  readonly usedProject: boolean;
  readonly files: readonly WatchedProjectFile[];
  readonly declarationScope?: (filename: string) => boolean;
  readonly declarations: readonly RecordedDeclarationSource[];
}

export interface CachedFrontendEntry {
  readonly result: FunctionFrontendResult;
  readonly recorded: RecordedTypeEffects;
}

export interface CachedComponentAnalysisEntry {
  readonly result: GeneratedComponentModuleAnalysis;
  readonly recorded: RecordedTypeEffects;
}

export interface PrecomputedProjectFrontend {
  readonly parsed: () => ParsedModule;
  readonly frontend: (admitAnonymousDefault: boolean) => FunctionFrontendResult;
}

interface CachedProjectModuleEntry {
  readonly source: string;
  parsed?: ParsedModule;
  hasAnonymousDefault?: boolean;
  frontendFalse?: CachedFrontendEntry;
  frontendTrue?: CachedFrontendEntry;
  componentAnalysis?: CachedComponentAnalysisEntry;
}

type ModuleGraphFacts = ModuleSemanticFacts & { dynamicImportSpecifiers: string[] };

interface CachedGraphEntry {
  readonly source: string;
  readonly vocabularyKey: string;
  readonly result: StableModuleGraphFacts;
}

/**
 * The facts are one frozen object per (file, source, vocabulary). Freezing is
 * what makes sharing safe: a consumer that used to push onto `relativeImports`
 * can no longer rewrite the cached analysis for every later reader, and the
 * same object can be handed to every scanner instead of a per-reader copy.
 */
export type StableModuleGraphFacts = ModuleSemanticFacts & {
  readonly dynamicImportSpecifiers: readonly string[];
};

function freezeGraphFacts(facts: ModuleGraphFacts): StableModuleGraphFacts {
  Object.freeze(facts.relativeImports);
  if (facts.moduleSpecifiers !== undefined) Object.freeze(facts.moduleSpecifiers);
  Object.freeze(facts.serverFunctionComponents);
  Object.freeze(facts.definedCustomElementTags);
  Object.freeze(facts.referencedCustomElementTags);
  Object.freeze(facts.compilerInteractionEvents);
  for (const fact of facts.componentLiveness) {
    Object.freeze(fact.triggerLoc);
    if (fact.dsd !== undefined) Object.freeze(fact.dsd);
    Object.freeze(fact);
  }
  Object.freeze(facts.componentLiveness);
  Object.freeze(facts.livenessDiagnostics);
  Object.freeze(facts.livenessWarnings);
  Object.freeze(facts.sideEffectStyleImports);
  Object.freeze(facts.dynamicImportSpecifiers);
  Object.freeze(facts);
  return facts;
}

export interface ProjectModuleCacheSlot {
  parsed(): ParsedModule;
  frontend(
    admitAnonymousDefault: boolean,
    compute: (parsed: ParsedModule) => CachedFrontendEntry,
    replay: (recorded: RecordedTypeEffects) => void,
  ): FunctionFrontendResult;
  componentAnalysis(
    compute: () => {
      readonly result: GeneratedComponentModuleAnalysis | null;
      readonly recorded: RecordedTypeEffects;
    },
    replay: (recorded: RecordedTypeEffects) => void,
  ): GeneratedComponentModuleAnalysis | null;
}

export interface ProjectModuleCache {
  clear(): void;
  /**
   * Drop the type-dependent layers only. Parsed ASTs and graph facts depend on
   * the module's own bytes and vocabulary, so a type-file edit does not force
   * every module in the graph through parsing again. The frontend IR is
   * rebuilt because it embeds resolved props facts.
   */
  invalidateTypeDependent(changed: string): void;
  analyzeModuleForGraph(
    source: string,
    fileName: string,
    vocabulary: readonly ModuleVocabularyDescriptor[],
  ): StableModuleGraphFacts;
  slot(fileKey: string, id: string, source: string): ProjectModuleCacheSlot;
}

export interface ModuleEffectRecorder {
  readonly observe: ProjectTypeObservation;
  markProjectUsed(): void;
  recordDeclaration(fileName: string, text: string): void;
  replay(recorded: RecordedTypeEffects): void;
  run<T>(fn: () => T): { readonly result: T; readonly recorded: RecordedTypeEffects };
}

export function createModuleEffectRecorder(
  input: {
    readonly toModuleId: (file: string) => string;
    readonly watch?: (file: string) => void;
    readonly observe?: ProjectTypeObservation;
  },
  sources: Map<string, string>,
): ModuleEffectRecorder {
  const baseFiles: WatchedProjectFile[] = [];
  let baseDeclarationScope: ((filename: string) => boolean) | undefined;
  let active:
    | {
        usedProject: boolean;
        files: WatchedProjectFile[];
        declarationScope?: (filename: string) => boolean;
        declarations: RecordedDeclarationSource[];
      }
    | undefined;

  return {
    observe: {
      file(filename: string, missing: boolean): void {
        baseFiles.push({ file: filename, missing });
        input.observe?.file(filename, missing);
      },
      declarationScope(includes: (filename: string) => boolean): void {
        baseDeclarationScope = includes;
        input.observe?.declarationScope(includes);
      },
    },
    markProjectUsed(): void {
      if (active !== undefined) active.usedProject = true;
    },
    recordDeclaration(fileName: string, text: string): void {
      sources.set(input.toModuleId(fileName), text);
      if (active !== undefined) active.declarations.push({ fileName, text });
    },
    replay(recorded: RecordedTypeEffects): void {
      if (recorded.usedProject) {
        if (recorded.declarationScope !== undefined) {
          input.observe?.declarationScope(recorded.declarationScope);
        }
        for (const dep of recorded.files) {
          input.observe?.file(dep.file, dep.missing);
          if (!dep.missing) input.watch?.(dep.file);
        }
        if (active !== undefined) {
          active.usedProject = true;
          if (recorded.declarationScope !== undefined) {
            active.declarationScope = recorded.declarationScope;
          }
          active.files.push(...recorded.files);
        }
      }
      for (const decl of recorded.declarations) {
        sources.set(input.toModuleId(decl.fileName), decl.text);
        if (active !== undefined) active.declarations.push(decl);
      }
    },
    run<T>(fn: () => T): { readonly result: T; readonly recorded: RecordedTypeEffects } {
      const previous = active;
      const frame = {
        usedProject: false,
        files: [] as WatchedProjectFile[],
        declarationScope: undefined as ((filename: string) => boolean) | undefined,
        declarations: [] as RecordedDeclarationSource[],
      };
      active = frame;
      try {
        const result = fn();
        const recorded: RecordedTypeEffects = {
          usedProject: frame.usedProject,
          files: frame.usedProject ? [...baseFiles, ...frame.files] : [],
          declarationScope: frame.usedProject
            ? (frame.declarationScope ?? baseDeclarationScope)
            : undefined,
          declarations: frame.declarations,
        };
        if (previous !== undefined) {
          if (recorded.usedProject) {
            previous.usedProject = true;
            if (recorded.declarationScope !== undefined) {
              previous.declarationScope = recorded.declarationScope;
            }
            previous.files.push(...recorded.files);
          }
          previous.declarations.push(...recorded.declarations);
        }
        return { result, recorded };
      } finally {
        active = previous;
      }
    },
  };
}

const vocabularyKeys = new WeakMap<readonly ModuleVocabularyDescriptor[], string>();

function vocabularyCacheKey(vocabulary: readonly ModuleVocabularyDescriptor[]): string {
  if (vocabulary.length === 0) return '';
  let cached = vocabularyKeys.get(vocabulary);
  if (cached === undefined) {
    cached = JSON.stringify(vocabulary);
    vocabularyKeys.set(vocabulary, cached);
  }
  return cached;
}

/**
 * Per-project AST, frontend-IR, component-analysis and module-graph cache.
 *
 * Invalidated on `invalidate(...)` or `reset()`, and shared across build phases
 * via `adoptProjectFrom`. Recorded watch/type effects replay on every hit.
 */
function referencesChanged(recorded: RecordedTypeEffects | undefined, key: string): boolean {
  if (recorded === undefined) return false;
  return (
    recorded.files.some((file) => canonicalPath(file.file) === key) ||
    recorded.declarations.some((declaration) => canonicalPath(declaration.fileName) === key) ||
    (recorded.declarationScope?.(key) ?? false)
  );
}

export function createProjectModuleCache(): ProjectModuleCache {
  const graphCache = new Map<string, CachedGraphEntry>();
  const moduleCache = new Map<string, CachedProjectModuleEntry>();

  return {
    clear(): void {
      graphCache.clear();
      moduleCache.clear();
    },
    invalidateTypeDependent(changed: string): void {
      const key = canonicalPath(changed);
      // A declaration file can change any consumer's resolved types, so it keeps
      // the conservative full reset. A component source edit only invalidates the
      // modules that actually read its declarations (plus its own slot).
      const declarationSurface = /\.(?:[cm]?ts|d\.ts)$/u.test(key) && !/\.tsx$/u.test(key);
      for (const [slotKey, entry] of moduleCache) {
        const owner = slotKey.slice(0, slotKey.indexOf('\0'));
        if (declarationSurface || owner === key) {
          entry.componentAnalysis = undefined;
          entry.frontendFalse = undefined;
          entry.frontendTrue = undefined;
          continue;
        }
        if (referencesChanged(entry.frontendFalse?.recorded, key)) entry.frontendFalse = undefined;
        if (referencesChanged(entry.frontendTrue?.recorded, key)) entry.frontendTrue = undefined;
        if (referencesChanged(entry.componentAnalysis?.recorded, key)) {
          entry.componentAnalysis = undefined;
        }
      }
    },
    analyzeModuleForGraph(
      source: string,
      fileName: string,
      vocabulary: readonly ModuleVocabularyDescriptor[],
    ): StableModuleGraphFacts {
      const vocabularyKey = vocabularyCacheKey(vocabulary);
      const cached = graphCache.get(fileName);
      if (
        cached !== undefined &&
        cached.source === source &&
        cached.vocabularyKey === vocabularyKey
      ) {
        return cached.result;
      }
      const frozen = freezeGraphFacts(analyzeModuleForGraph(source, fileName, vocabulary));
      graphCache.set(fileName, { source, vocabularyKey, result: frozen });
      return frozen;
    },
    slot(fileKey: string, id: string, source: string): ProjectModuleCacheSlot {
      const key = `${fileKey}\0${id}`;
      let entry = moduleCache.get(key);
      if (entry === undefined || entry.source !== source) {
        entry = { source };
        moduleCache.set(key, entry);
      }
      const current = entry;
      const getParsed = (): ParsedModule =>
        (current.parsed ??= typescriptParser.parseModule(source, id));

      return {
        parsed: getParsed,
        frontend(admitAnonymousDefault, compute, replay): FunctionFrontendResult {
          const hit = admitAnonymousDefault ? current.frontendTrue : current.frontendFalse;
          if (hit !== undefined) {
            replay(hit.recorded);
            return hit.result;
          }
          const parsed = getParsed();
          const computed = compute(parsed);
          if (computed.result.module !== null) {
            const hasAnon = (current.hasAnonymousDefault ??= parsed.sourceFile.statements.some(
              (statement) => anonymousDefaultFunction(statement) !== undefined,
            ));
            if (!hasAnon) {
              current.frontendFalse = computed;
              current.frontendTrue = computed;
            } else if (admitAnonymousDefault) {
              current.frontendTrue = computed;
            } else {
              current.frontendFalse = computed;
            }
          }
          return computed.result;
        },
        componentAnalysis(compute, replay): GeneratedComponentModuleAnalysis | null {
          if (current.componentAnalysis !== undefined) {
            replay(current.componentAnalysis.recorded);
            return current.componentAnalysis.result;
          }
          const computed = compute();
          if (computed.result !== null) {
            current.componentAnalysis = {
              result: computed.result,
              recorded: computed.recorded,
            };
          }
          return computed.result;
        },
      };
    },
  };
}
