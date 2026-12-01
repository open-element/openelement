/**
 * consumer-packaged-starter-boundary.ts — the dependency-surface boundary
 * helpers of the packed-artifact starter consumer walkthrough
 * (tools/release/consumer-packaged-starter.ts).
 *
 * The packed starter must resolve exclusively through its package.json
 * dependency surface: any @openelement/* bare specifier surviving in the built
 * SSR bundle outside that surface would only resolve through workspace aliases
 * a real consumer does not have.
 */

import { extractStaticModuleSpecifiers } from '../lib/typescript-ast.ts';

//
// The packed starter must resolve exclusively through its package.json
// dependency surface: any @openelement/* bare specifier surviving in the
// built SSR bundle outside that surface would only resolve through workspace
// aliases a real consumer does not have.

function isBareSpecifier(specifier: string): boolean {
  return (
    !specifier.startsWith('.') &&
    !specifier.startsWith('/') &&
    !specifier.startsWith('file:') &&
    !specifier.startsWith('http:') &&
    !specifier.startsWith('https:') &&
    !specifier.startsWith('data:') &&
    !specifier.startsWith('node:') &&
    !specifier.startsWith('npm:')
  );
}

function isCoveredByDependency(specifier: string, dependencies: Record<string, string>): boolean {
  if (Object.hasOwn(dependencies, specifier)) return true;
  return Object.keys(dependencies).some((name) => specifier.startsWith(`${name}/`));
}

export function findMissingGeneratedImports(
  source: string,
  dependencies: Record<string, string>,
): string[] {
  const specifiers = new Set<string>();
  for (const { value } of extractStaticModuleSpecifiers(source)) {
    if (isBareSpecifier(value)) specifiers.add(value);
  }
  return [...specifiers]
    .filter((specifier) => !isCoveredByDependency(specifier, dependencies))
    .sort();
}
