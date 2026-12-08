import {
  analyzeGeneratedComponentModule,
  compileGeneratedElementCrossModuleIfAdmitted,
  compileGeneratedElementIfAdmitted,
  compileGeneratedRecipeModuleIfAdmitted,
  compileServerComponentIfAdmitted,
  type ModuleSemanticFacts,
  type ModuleVocabularyDescriptor,
  type compiledElementPlugin,
} from '@openelement/compiler';
import type { Environment } from 'vite';

interface ProjectScope {
  readonly root: string;
  readonly addWatchFile: (file: string) => void;
  readonly environment?: Environment;
}

type ProjectCompile<Options, Result> = (
  source: string,
  moduleId: string,
  file: string,
  options: Options,
  scope?: ProjectScope,
) => Result;

export type CompileGeneratedInProject = ProjectCompile<
  Parameters<typeof compileGeneratedElementCrossModuleIfAdmitted>[2],
  ReturnType<typeof compileGeneratedElementCrossModuleIfAdmitted>
>;

/**
 * The project's frozen module-graph facts: one object per (file, source,
 * vocabulary), owned by the project's module cache. The router's discovery
 * scans read exactly this shape and never keep a cache of their own (DUP-01).
 */
export type ProjectModuleGraphFacts = ModuleSemanticFacts & {
  readonly dynamicImportSpecifiers: readonly string[];
};

interface SourceCompiler {
  readonly compileGeneratedElement: CompileGeneratedInProject;
  readonly compileServerComponent: ProjectCompile<
    Parameters<typeof compileServerComponentIfAdmitted>[2],
    ReturnType<typeof compileServerComponentIfAdmitted>
  >;
  readonly compileGeneratedRecipeModule: ProjectCompile<
    Parameters<typeof compileGeneratedRecipeModuleIfAdmitted>[2],
    ReturnType<typeof compileGeneratedRecipeModuleIfAdmitted>
  >;
  readonly analyzeGeneratedComponentModule: (
    source: string,
    moduleId: string,
    file: string,
    scope?: ProjectScope,
  ) => ReturnType<typeof analyzeGeneratedComponentModule>;
}

export interface CompilerProject extends SourceCompiler {
  /**
   * The project's frozen module-graph facts (one object per file, source and
   * vocabulary). The build's scans read the SAME project the transform compiles
   * in, so the facts have one owner and one lifecycle (DUP-01).
   */
  readonly analyzeModuleForGraph: (
    source: string,
    file: string,
    vocabulary: readonly ModuleVocabularyDescriptor[],
  ) => ProjectModuleGraphFacts;
  readonly adoptProjectFrom: (source: CompilerProject) => boolean;
  readonly clearWatch: (environment: Environment, file: string) => void;
}

/**
 * The private capability of the Compiler plugin instances created by Router.
 *
 * The graph-fact analyzer lives beside `openElementProject` on the same plugin
 * api and reads the same project owner, so this returns the api's project
 * object ITSELF with the analyzer attached: one capability identity per plugin
 * instance, and a scan built from it reads the project the transform compiles
 * in instead of a second compiler instance (DUP-01).
 */
export function compilerProjectOf(
  plugin: ReturnType<typeof compiledElementPlugin>,
): CompilerProject {
  const api = plugin.api as {
    analyzeModuleForGraph: CompilerProject['analyzeModuleForGraph'];
    openElementProject: CompilerProject;
  };
  return Object.assign(api.openElementProject, {
    analyzeModuleForGraph: api.analyzeModuleForGraph,
  });
}

/** Direct source scans have no TypeScript project or Vite dependency observer. */
export const sourceCompiler: SourceCompiler = {
  compileGeneratedElement: (source, id, _file, options) =>
    options.componentModules === null
      ? compileGeneratedElementIfAdmitted(source, id, options)
      : compileGeneratedElementCrossModuleIfAdmitted(source, id, options),
  compileServerComponent: (source, id, _file, options) =>
    compileServerComponentIfAdmitted(source, id, options),
  compileGeneratedRecipeModule: (source, id, _file, options) =>
    compileGeneratedRecipeModuleIfAdmitted(source, id, options),
  analyzeGeneratedComponentModule,
};
