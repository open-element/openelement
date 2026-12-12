import * as compiledRuntime from '../../../../element/src/internal/compiled/leaf-runtime.ts';

const SSR_EXPORT = /^export function ([\w$]+)\(/gm;
const RUNTIME_IMPORT = /^import \{([^}]+)\} from [^;]+;$/m;

export function bindRuntime(
  module: string,
  runtime: '__oe_runtime' | 'window.__oeRuntime',
): string {
  const importMatch = module.match(RUNTIME_IMPORT);
  if (importMatch === null) throw new Error('generated module has no runtime import');
  const imported = importMatch[1]!
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
  return module
    .replace(RUNTIME_IMPORT, `const { ${imported.join(', ')} } = ${runtime};`)
    .replace(/^export function /gm, 'function ');
}

/** Run all emitted functions with the same leaf helpers the browser bundles. */
export function instantiate(module: string): Record<string, unknown> {
  const exported = [...module.matchAll(SSR_EXPORT)].map((match) => match[1]!);
  const body = bindRuntime(module, '__oe_runtime');
  const factory = new Function(
    '__oe_runtime',
    `"use strict";\n${body}\nreturn { ${exported.join(', ')} };`,
  ) as (runtime: Record<string, unknown>) => Record<string, unknown>;
  return factory(compiledRuntime);
}
