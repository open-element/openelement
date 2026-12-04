import type { compileGeneratedElementCrossModuleIfAdmitted } from '@openelement/compiler';
import type { Plugin } from 'vite';

export type CompileGeneratedInProject = (
  source: string,
  moduleId: string,
  file: string,
  options: Parameters<typeof compileGeneratedElementCrossModuleIfAdmitted>[2],
) => ReturnType<typeof compileGeneratedElementCrossModuleIfAdmitted>;

interface ProjectScope {
  readonly root: string;
  readonly workspaceRoot?: string;
}

/** Bind the Compiler plugin's private fact source to this build's path scope. */
export function readGeneratedProjectCompiler(
  plugin: Plugin,
  scope?: ProjectScope,
): CompileGeneratedInProject | undefined {
  const api: unknown = plugin.api;
  if (typeof api !== 'object' || api === null || !('openElementProject' in api)) return undefined;
  const project = api.openElementProject;
  if (
    typeof project !== 'object' ||
    project === null ||
    !('compileGeneratedElement' in project) ||
    typeof project.compileGeneratedElement !== 'function'
  )
    return undefined;
  const compile = project.compileGeneratedElement as (
    ...args: [...Parameters<CompileGeneratedInProject>, scope?: ProjectScope]
  ) => ReturnType<CompileGeneratedInProject>;
  return (...args) => compile.call(project, ...args, scope);
}
