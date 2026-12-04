import {
  analyzeGeneratedComponentModule,
  compileGeneratedElementCrossModuleIfAdmitted,
  compileGeneratedElementIfAdmitted,
  compileGeneratedRecipeModuleIfAdmitted,
  compileServerComponentIfAdmitted,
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
  readonly adoptProjectFrom: (source: CompilerProject) => boolean;
  readonly clearWatch: (environment: Environment, file: string) => void;
}

/** The private capability of the Compiler plugin instances created by Router. */
export function compilerProjectOf(
  plugin: ReturnType<typeof compiledElementPlugin>,
): CompilerProject {
  return (plugin.api as { openElementProject: CompilerProject }).openElementProject;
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
