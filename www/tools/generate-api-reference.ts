/**
 * API + Custom Element reference generator (#1158 lineage, 1.0 alpha surface).
 *
 * Builds www/app/data/_generated-api-reference.ts from the real public exports
 * of every supported subpath of the retained 1.0 packages (TypeScript
 * enumeration of the export map declared in each packages/<name>/package.json),
 * their JSDoc, their signatures and option-bag members, the config option
 * table derived from the router's application options type, and the
 * @openelement/ui compiler manifest (tags/attributes/slots/CSS parts/SSR/
 * claim/activation). `--check` regenerates and requires byte-identical output —
 * the CI drift gate.
 *
 * Derived artifacts (P6): a signature, an option table and a JSDoc summary are
 * facts that already exist in the source; this generator renders them instead
 * of letting the site restate them by hand. Cross-package `@openelement/*`
 * imports are pinned to workspace sources via `ts.CompilerOptions.paths` built
 * from each package's package.json exports (the rule
 * tools/repo/check-public-interface-snapshot.ts established), so a re-exported
 * symbol resolves to its real declaration and JSDoc instead of to whatever
 * node_modules layout the generating machine happens to have.
 *
 * Undocumented-export gate (#1414): an export without a JSDoc summary fails
 * generation, so `www#check:api-reference` (gate:release, the release train)
 * turns red the moment a new export lands without its rustdoc-style comment.
 * The @openelement/ui
 * compiler manifest description is the documented fallback for UI element
 * classes — it is generated from the element's own `@element` meta, not
 * hand-copied.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';
import {
  type ApiReferenceBuild,
  type ElementRecord,
  type ExportRecord,
  type PackageRecord,
  anchorFor,
  enumerateExports,
  entryRecord,
  repoRoot,
  subpathLabel,
  workspacePaths,
} from './api-reference-surface.ts';
import { readConfigOptions } from './api-reference-config-options.ts';
import { renderApiReferenceModule } from './api-reference-render.ts';
import { readPackages, releasePublishOrder } from '../../tools/lib/package-graph.ts';

// The split siblings own these declarations; re-export them so this entry keeps
// the export surface it had before the Alpha18 wave-5 size pass.
export type { ApiReferenceBuild } from './api-reference-surface.ts';
export { renderApiReferenceModule } from './api-reference-render.ts';

export const API_REFERENCE_ARTIFACT = 'www/app/data/_generated-api-reference.ts';
const UI_MANIFEST = 'packages/ui/src/generated-manifest.json';

export async function buildApiReference(): Promise<ApiReferenceBuild> {
  const failures: string[] = [];
  const manifest = JSON.parse(await readFile(join(repoRoot, UI_MANIFEST), 'utf8')) as {
    declarations?: Array<Record<string, unknown>>;
  };
  const manifestDescriptionByClass = new Map<string, string>();
  for (const declaration of manifest.declarations ?? []) {
    manifestDescriptionByClass.set(
      String(declaration.className ?? ''),
      String(declaration.description ?? ''),
    );
  }

  const packages = releasePublishOrder(await readPackages());
  const paths = workspacePaths(packages);
  const anchors = new Set<string>();
  const records: PackageRecord[] = [];

  for (const info of packages) {
    const exportsMap =
      typeof info.exports === 'string'
        ? { '.': info.exports }
        : ((info.exports ?? {}) as Record<string, string>);
    const shortName = info.name.slice(info.name.lastIndexOf('/') + 1);
    const subpaths: SubpathRecord[] = [];

    for (const subpath of Object.keys(exportsMap).sort()) {
      const target = exportsMap[subpath];
      if (typeof target !== 'string') {
        failures.push(`${info.name}: subpath '${subpath}' has no exports target`);
        continue;
      }
      // Artifact-resolution subpaths (`/<pkg>/internal/...`) are emitted-code
      // import targets, not author API: the compiler writes the specifier into
      // a generated module so a packed consumer can resolve it. They carry no
      // stability promise and no JSDoc summary obligation, and documenting
      // their symbols would claim they are public surface. The convention is
      // the rule, not a hand-maintained list, so a new internal subpath cannot
      // silently enter the author-facing reference either.
      if (/\/internal\//.test(subpath)) continue;
      // Non-module targets (the CSS style assets the Tailwind entry and
      // plain-CSS consumers import, #1505) declare no symbols: there is no
      // export surface to enumerate, so they are skipped rather than failed.
      // Ambient-declaration targets (#1558's `./css-modules` — a wildcard
      // `declare module` carrier consumed through tsconfig `types`) are the
      // same category: a global script has no module symbol to enumerate.
      if (!/\.(?:[cm]?tsx?)$/.test(target) || /\.d\.ts$/.test(target)) continue;
      const entryFile = `${info.dir}/${target.replace(/^\.\//, '')}`;
      let enumerated: ExportRecord[];
      try {
        enumerated = enumerateExports(entryFile, repoRoot, paths);
        if (enumerated.length === 0 && typeof info.exports === 'string') {
          enumerated = [entryRecord(entryFile, repoRoot)];
        }
      } catch (error) {
        failures.push(`${info.name}/${subpathLabel(subpath)}: enumeration failed: ${error}`);
        continue;
      }
      for (const record of enumerated) {
        if (info.name === '@openelement/ui' && record.summary === '') {
          const manifestDescription = manifestDescriptionByClass.get(record.name);
          if (manifestDescription) record.summary = manifestDescription;
        }
        record.anchor = anchorFor(shortName, subpath, record.name);
        if (anchors.has(record.anchor)) failures.push(`duplicate anchor '${record.anchor}'`);
        anchors.add(record.anchor);
        // The undocumented-export gate: a public export with no JSDoc summary
        // is a promise nobody wrote down.
        if (record.summary === '') {
          failures.push(
            `${info.name}/${subpathLabel(subpath)}#${record.name} has no JSDoc summary ` +
              `(${record.source.path}:${record.source.line})`,
          );
        }
      }
      subpaths.push({ subpath, label: subpathLabel(subpath), exports: enumerated });
    }

    records.push({
      id: shortName,
      name: info.name,
      importPath: info.name,
      supportedSubpaths: Object.keys(exportsMap).sort(),
      internalSubpaths: [],
      subpaths,
    });
  }

  const elements: ElementRecord[] = [];
  for (const declaration of manifest.declarations ?? []) {
    const tag = String(declaration.tagName);
    const openElement = (declaration.openElement ?? {}) as Record<string, unknown>;
    const anchor = `ce-${tag}`;
    if (anchors.has(anchor)) failures.push(`duplicate anchor '${anchor}'`);
    anchors.add(anchor);
    elements.push({
      tag,
      className: String(declaration.className ?? ''),
      description: String(declaration.description ?? ''),
      layer: String(openElement.layer ?? ''),
      hydrate: String(openElement.hydrate ?? ''),
      status: String(openElement.status ?? ''),
      module: String(openElement.module ?? ''),
      attributes: (declaration.attributes ?? []) as unknown[],
      events: (declaration.events ?? []) as unknown[],
      slots: (declaration.slots ?? []) as unknown[],
      cssParts: (declaration.cssParts ?? []) as unknown[],
      anchor,
    });
  }
  elements.sort((a, b) => a.tag.localeCompare(b.tag));

  const configOptions = readConfigOptions(paths);

  return { packages: records, elements, configOptions, failures };
}

if (import.meta.main) {
  const check = process.argv.slice(2).includes('--check');
  const build = await buildApiReference();
  if (build.failures.length > 0) {
    console.error('API reference validation failed:');
    for (const failure of build.failures) console.error(`- ${failure}`);
    process.exit(1);
  }
  const module = renderApiReferenceModule(build);
  if (check) {
    let existing: string;
    try {
      existing = await readFile(join(repoRoot, API_REFERENCE_ARTIFACT), 'utf8');
    } catch {
      console.error(
        `${API_REFERENCE_ARTIFACT} is missing; run pnpm --filter @openelement/www run generate:api-reference`,
      );
      process.exit(1);
    }
    if (existing !== module) {
      console.error(
        `${API_REFERENCE_ARTIFACT} is stale; run pnpm --filter @openelement/www run generate:api-reference`,
      );
      process.exit(1);
    }
    console.log(`API reference check passed (${API_REFERENCE_ARTIFACT} is byte-identical).`);
  } else {
    await writeFile(join(repoRoot, API_REFERENCE_ARTIFACT), module);
    const exportCount = build.packages.reduce(
      (sum, pkg) => sum + pkg.subpaths.reduce((inner, sub) => inner + sub.exports.length, 0),
      0,
    );
    console.log(
      `Wrote ${build.packages.length} packages (${exportCount} documented exports) and ` +
        `${build.elements.length} custom elements to ${API_REFERENCE_ARTIFACT}`,
    );
  }
}
