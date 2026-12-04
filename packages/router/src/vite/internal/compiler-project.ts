import type {
  analyzeGeneratedComponentModule,
  compileGeneratedElementCrossModuleIfAdmitted,
  compileGeneratedRecipeModuleIfAdmitted,
  compileServerComponentIfAdmitted,
} from '@openelement/compiler';
import type { Environment, Plugin } from 'vite';

export interface CompilerModuleObservation {
  readonly environment: Environment;
  readonly addWatchFile: (file: string) => void;
}

type ProjectCompile<Options, Result> = (
  source: string,
  moduleId: string,
  file: string,
  options: Options,
  observation?: CompilerModuleObservation,
) => Result;

type GeneratedOptions = Parameters<typeof compileGeneratedElementCrossModuleIfAdmitted>[2];
type GeneratedResult = ReturnType<typeof compileGeneratedElementCrossModuleIfAdmitted>;
type ServerOptions = Parameters<typeof compileServerComponentIfAdmitted>[2];
type ServerResult = ReturnType<typeof compileServerComponentIfAdmitted>;
type RecipeOptions = Parameters<typeof compileGeneratedRecipeModuleIfAdmitted>[2];
type RecipeResult = ReturnType<typeof compileGeneratedRecipeModuleIfAdmitted>;

export type CompileGeneratedInProject = ProjectCompile<GeneratedOptions, GeneratedResult>;

export interface CompilerProject {
  readonly handle: object;
  readonly compile: CompileGeneratedInProject;
  readonly compileServer?: ProjectCompile<ServerOptions, ServerResult>;
  readonly compileRecipe?: ProjectCompile<RecipeOptions, RecipeResult>;
  readonly analyzeRecipe?: (
    source: string,
    moduleId: string,
    file: string,
    addWatchFile?: CompilerModuleObservation['addWatchFile'],
  ) => ReturnType<typeof analyzeGeneratedComponentModule>;
  readonly clearWatch?: (environment: Environment, file: string) => void;
}

interface ProjectScope {
  readonly root: string;
  readonly workspaceRoot?: string;
}

function compilerProjectHandle(plugin: Plugin): object | undefined {
  const api: unknown = plugin.api;
  if (typeof api !== 'object' || api === null || !('openElementProject' in api)) return undefined;
  const project = api.openElementProject;
  return typeof project === 'object' && project !== null ? project : undefined;
}

function projectMethod<Method extends (...args: never[]) => unknown>(
  project: object,
  name: string,
): Method | undefined {
  const method = (project as Record<string, unknown>)[name];
  return typeof method === 'function' ? (method.bind(project) as Method) : undefined;
}

function scopedCompile<Options, Result>(
  project: object,
  name: string,
  scope?: ProjectScope,
): ProjectCompile<Options, Result> | undefined {
  const compile = projectMethod<
    (
      source: string,
      id: string,
      file: string,
      options: Options,
      scope?: ProjectScope & Partial<CompilerModuleObservation>,
    ) => Result
  >(project, name);
  if (compile === undefined) return undefined;
  return (source, id, file, options, observation) =>
    compile(
      source,
      id,
      file,
      options,
      scope === undefined || observation === undefined ? scope : { ...scope, ...observation },
    );
}

/** Bind the Compiler plugin's private fact source to this build's path scope. */
export function readCompilerProject(
  plugin: Plugin,
  scope?: ProjectScope,
): CompilerProject | undefined {
  const project = compilerProjectHandle(plugin);
  if (project === undefined) return undefined;
  const compile = scopedCompile<GeneratedOptions, GeneratedResult>(
    project,
    'compileGeneratedElement',
    scope,
  );
  if (compile === undefined) return undefined;
  const compileServer = scopedCompile<ServerOptions, ServerResult>(
    project,
    'compileServerComponent',
    scope,
  );
  const compileRecipe = scopedCompile<RecipeOptions, RecipeResult>(
    project,
    'compileGeneratedRecipeModule',
    scope,
  );
  const analyzeRecipe = projectMethod<
    (
      source: string,
      id: string,
      file: string,
      scope?: ProjectScope & Partial<Pick<CompilerModuleObservation, 'addWatchFile'>>,
    ) => ReturnType<typeof analyzeGeneratedComponentModule>
  >(project, 'analyzeGeneratedComponentModule');
  const clearWatch = projectMethod<NonNullable<CompilerProject['clearWatch']>>(
    project,
    'clearWatch',
  );
  return {
    handle: project,
    compile,
    ...(compileServer === undefined ? {} : { compileServer }),
    ...(compileRecipe === undefined ? {} : { compileRecipe }),
    ...(analyzeRecipe === undefined
      ? {}
      : {
          analyzeRecipe: (source, id, file, addWatchFile) =>
            analyzeRecipe(
              source,
              id,
              file,
              scope === undefined || addWatchFile === undefined
                ? scope
                : { ...scope, addWatchFile },
            ),
        }),
    ...(clearWatch === undefined ? {} : { clearWatch }),
  };
}

/** Use the preflight's project facts while keeping each Vite transform's own role. */
export function shareCompilerProject(plugin: Plugin, source?: CompilerProject): void {
  if (source === undefined) return;
  const project = compilerProjectHandle(plugin);
  if (
    project !== undefined &&
    'adoptProjectFrom' in project &&
    typeof project.adoptProjectFrom === 'function'
  ) {
    project.adoptProjectFrom(source.handle);
  }
}
