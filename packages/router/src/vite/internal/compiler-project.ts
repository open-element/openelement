import type {
  compileGeneratedElementCrossModuleIfAdmitted,
  compileServerComponentIfAdmitted,
} from '@openelement/compiler';
import type { Environment, Plugin } from 'vite';

export type CompileGeneratedInProject = (
  source: string,
  moduleId: string,
  file: string,
  options: Parameters<typeof compileGeneratedElementCrossModuleIfAdmitted>[2],
) => ReturnType<typeof compileGeneratedElementCrossModuleIfAdmitted>;

type CompileServerInProject = (
  source: string,
  moduleId: string,
  file: string,
  options: Parameters<typeof compileServerComponentIfAdmitted>[2],
) => ReturnType<typeof compileServerComponentIfAdmitted>;

export interface CompilerModuleObservation {
  readonly environment: Environment;
  readonly addWatchFile: (file: string) => void;
}

type ObservedCompile<Compile extends (...args: never[]) => unknown> = (
  ...args: [...Parameters<Compile>, observation?: CompilerModuleObservation]
) => ReturnType<Compile>;

export interface CompilerProject {
  readonly handle: object;
  readonly compile: ObservedCompile<CompileGeneratedInProject>;
  readonly compileServer?: ObservedCompile<CompileServerInProject>;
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

/** Bind the Compiler plugin's private fact source to this build's path scope. */
export function readCompilerProject(
  plugin: Plugin,
  scope?: ProjectScope,
): CompilerProject | undefined {
  const project = compilerProjectHandle(plugin);
  if (
    project === undefined ||
    !('compileGeneratedElement' in project) ||
    typeof project.compileGeneratedElement !== 'function'
  )
    return undefined;
  const compile = project.compileGeneratedElement as (
    ...args: [...Parameters<CompileGeneratedInProject>, scope?: ProjectScope]
  ) => ReturnType<CompileGeneratedInProject>;
  const compileServer =
    'compileServerComponent' in project && typeof project.compileServerComponent === 'function'
      ? (project.compileServerComponent as (
          ...args: [...Parameters<CompileServerInProject>, scope?: ProjectScope]
        ) => ReturnType<CompileServerInProject>)
      : undefined;
  const clearWatch =
    'clearWatch' in project && typeof project.clearWatch === 'function'
      ? project.clearWatch
      : undefined;
  const scopeFor = (observation: CompilerModuleObservation | undefined) =>
    scope === undefined || observation === undefined ? scope : { ...scope, ...observation };
  return {
    handle: project,
    compile: (source, id, file, options, observation) =>
      compile.call(project, source, id, file, options, scopeFor(observation)),
    ...(compileServer === undefined
      ? {}
      : {
          compileServer: (source, id, file, options, observation) =>
            compileServer.call(project, source, id, file, options, scopeFor(observation)),
        }),
    ...(clearWatch === undefined
      ? {}
      : { clearWatch: (environment, file) => clearWatch.call(project, environment, file) }),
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
