import type {
  compileGeneratedElementCrossModuleIfAdmitted,
  compileServerComponentIfAdmitted,
} from '@openelement/compiler';
import type { Plugin } from 'vite';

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

export interface CompilerProject {
  readonly handle: object;
  readonly compile: CompileGeneratedInProject;
  readonly compileServer?: CompileServerInProject;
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
  return {
    handle: project,
    compile: (...args) => compile.call(project, ...args, scope),
    ...(compileServer === undefined
      ? {}
      : { compileServer: (...args) => compileServer.call(project, ...args, scope) }),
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
