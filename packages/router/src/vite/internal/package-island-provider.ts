import { parseSync } from 'vite';

/**
 * Prove the module behind named constructor re-exports. A packed package can
 * expose an authoring façade and forward a constructor from its compiled
 * module. In direct activation Rollup may omit that façade entirely.
 */
export async function resolvePackageIslandProvider(
  facade: { id: string; code: string | null; importedIds: readonly string[] } | null,
  constructorExports: readonly string[],
  resolveTarget: (
    source: string,
    importer: string,
  ) => Promise<
    | {
        id: string;
        exportNames: readonly string[];
      }
    | undefined
  >,
): Promise<string | undefined> {
  if (!facade?.code) return undefined;

  const { errors, module } = parseSync(facade.id, facade.code, { lang: 'js' });
  // The parser reports a syntax error in `errors` instead of throwing; a façade
  // that does not parse must fail the build, not be read as an empty module.
  if (errors.length > 0) {
    throw new Error(
      `[openElement] the package island facade ${facade.id} does not parse: ${errors[0].message}`,
    );
  }

  const forwards = new Map<string, { source: string; name: string }>();
  for (const { entries } of module.staticExports) {
    for (const { start, end, moduleRequest, exportName, importName } of entries) {
      if (moduleRequest === null || exportName.name === null || importName.name === null) continue;
      // Oxc also resolves local import aliases. Only names written in the
      // export specifier itself prove a direct constructor forward.
      if (importName.start === null || importName.start < start || importName.start >= end)
        continue;
      if (forwards.has(exportName.name)) return undefined;
      forwards.set(exportName.name, { source: moduleRequest.value, name: importName.name });
    }
  }

  const providers = new Set<string>();
  for (const name of constructorExports) {
    const forward = forwards.get(name);
    if (!forward) return undefined;
    const target = await resolveTarget(forward.source, facade.id);
    if (
      !target ||
      !facade.importedIds.includes(target.id) ||
      !target.exportNames.includes(forward.name)
    ) {
      return undefined;
    }
    providers.add(target.id);
  }

  return providers.size === 1 ? providers.values().next().value : undefined;
}
