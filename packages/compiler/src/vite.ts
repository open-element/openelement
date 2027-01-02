import path from 'node:path';
import type { Plugin } from 'vite';
import { compileComponent } from './compile.ts';
import type { CompileComponentOptions, CompileServerModuleOptions } from './compile.ts';
import { generateServerModule } from './codegen-ssr.ts';
import type { ResolveImport } from './codegen-ssr.ts';
import { analyzeModule } from './liveness.ts';
import { throwIfErrorDiagnostics, transformTypeScript } from './parse.ts';
export interface ElementPluginOptions {
  readonly ssr?: boolean;
  readonly resolveImport?: ResolveImport;
  readonly styles?: readonly string[];
  readonly stripSideEffectCss?: boolean;
}
function isJsxModuleId(id: string): boolean {
  const clean = id.split('?', 1)[0] ?? id;
  return (
    !clean.startsWith('\0') &&
    !clean.endsWith('.d.ts') &&
    !clean.includes('/node_modules/') &&
    (clean.endsWith('.tsx') || clean.endsWith('.jsx'))
  );
}
export function element(options?: ElementPluginOptions): Plugin {
  let root = process.cwd();
  return {
    name: 'openelement:element',
    enforce: 'pre',
    configResolved(config): void {
      root = config.root;
    },
    async transform(code, id, transformOptions): Promise<{ code: string; map: null } | null> {
      if (!isJsxModuleId(id)) return null;
      const cleanId = id.split('?', 1)[0] ?? id;
      const environment = (this as unknown as { environment?: { name?: string } }).environment;
      const isSsr = Boolean(options?.ssr || transformOptions?.ssr || environment?.name === 'ssr');
      const resolveStyleUrl = (specifier: string, importer: string): string => {
        if (specifier.startsWith('.') || specifier.startsWith('/')) {
          const resolved = specifier.startsWith('/')
            ? path.join(root, specifier)
            : path.resolve(path.dirname(importer), specifier);
          const relative = path.relative(root, resolved).replace(/\\/g, '/');
          if (!relative.startsWith('..')) return `/${relative}`;
        }
        return specifier;
      };
      const result = compileComponent(code, {
        filePath: cleanId,
        resolveImport: options?.resolveImport,
        styles: options?.styles,
        resolveStyleUrl,
        stripSideEffectCss: options?.stripSideEffectCss,
        __oeTarget: isSsr ? 'server' : 'client',
      } as CompileComponentOptions & { readonly __oeTarget: 'server' | 'client' });
      const emitted = isSsr ? result.ssrCode : result.clientCode;
      return { code: await transformTypeScript(emitted, cleanId, 'js'), map: null };
    },
  };
}
export function compileServerComponentIfAdmitted(
  source: string,
  filePath: string,
  options?: Omit<CompileServerModuleOptions, 'filePath'>,
): { readonly code: string } | null {
  const analysis = analyzeModule(source, filePath, {
    clientOnly: options?.clientOnly,
    tag: options?.tag,
  });
  throwIfErrorDiagnostics(analysis.diagnostics);
  if (analysis.components.length === 0) return null;
  const primary = analysis.defaultComponent ?? analysis.components[0]!;
  if (primary.liveness === 'live') return null;
  return { code: generateServerModule(analysis, options) };
}
