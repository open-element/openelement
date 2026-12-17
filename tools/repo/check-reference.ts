import { isDeepStrictEqual } from 'node:util';
import assert from 'node:assert/strict';
/** Inspect the public exports and UI manifest for the release documentation check. */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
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
} from './api-reference-surface.ts';
import { entryPrograms, isTypeScriptEntry } from '../lib/typescript-ast.ts';
import { workspacePaths, readPackages, releasePublishOrder } from '../lib/package-graph.ts';

const UI_MANIFEST = 'packages/ui/src/generated-manifest.json';

async function buildApiReference(): Promise<ApiReferenceBuild> {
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

  const packages = releasePublishOrder(await readPackages(join(repoRoot, 'packages')));
  const load = entryPrograms(workspacePaths(packages));
  const anchors = new Set<string>();
  const records: PackageRecord[] = [];

  for (const info of packages) {
    const exportsMap =
      typeof info.exports === 'string'
        ? { '.': info.exports }
        : ((info.exports ?? {}) as Record<string, string>);
    const shortName = info.name.slice(info.name.lastIndexOf('/') + 1);
    const supportedSubpaths: string[] = [];
    const internalSubpaths: string[] = [];
    const subpaths: PackageRecord['subpaths'] = [];

    for (const subpath of Object.keys(exportsMap).sort()) {
      const target = exportsMap[subpath];
      if (typeof target !== 'string') {
        failures.push(`${info.name}: subpath '${subpath}' has no exports target`);
        continue;
      }
      // Internal import targets serve generated modules and cross-package
      // tooling. List the subpaths with an internal marker and keep their
      // declarations out of the author-facing symbol reference.
      if (subpath.startsWith('./internal/')) {
        internalSubpaths.push(subpath);
        continue;
      }
      supportedSubpaths.push(subpath);
      if (!isTypeScriptEntry(target)) continue;
      const entryFile = `${info.dir}/${target.replace(/^\.\//, '')}`;
      let enumerated: ExportRecord[];
      try {
        enumerated = enumerateExports(entryFile, repoRoot, load);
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
      supportedSubpaths,
      internalSubpaths,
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
      propertyOnly: (declaration.propertyOnly ?? []) as unknown[],
      attributes: (declaration.attributes ?? []) as unknown[],
      events: (declaration.events ?? []) as unknown[],
      slots: (declaration.slots ?? []) as unknown[],
      cssParts: (declaration.cssParts ?? []) as unknown[],
      anchor,
    });
  }
  elements.sort((a, b) => a.tag.localeCompare(b.tag));

  return { packages: records, elements, failures };
}

import { buildErrorCodes } from './error-codes.ts';
import { buildInstallCommand } from './install-command.ts';
import { emitSummary } from './checker-io.ts';
import { QUICKSTART_INSTALL_COMMAND } from '../../www/lib/quickstart.ts';

const { failures, ...api } = await buildApiReference();
const errors = await buildErrorCodes();
const install = await buildInstallCommand();
assert.deepEqual([...failures, ...errors.failures, ...install.failures], []);
assert.equal(QUICKSTART_INSTALL_COMMAND, install.command);

// Update the release documentation explicitly. Normal site builds never load this tool.
if (process.argv.includes('--write')) {
  const paths = new Map<string, string[]>();
  const packages = api.packages.map(({ id, supportedSubpaths, internalSubpaths, subpaths }) => {
    for (const { subpath, exports } of subpaths) {
      for (const { anchor: _anchor, stability: _stability, options, ...item } of exports) {
        const key = JSON.stringify(options.length ? { ...item, options } : item);
        const imports = paths.get(key) ?? [];
        imports.push(id + subpath.slice(1));
        paths.set(key, imports);
      }
    }
    return {
      id,
      supportedSubpaths,
      internalSubpaths,
      entries: subpaths.map(({ subpath }) => subpath),
    };
  });
  const declarations = Array.from(paths, ([key, imports]) => ({ ...JSON.parse(key), imports }));
  const records = {
    packages,
    declarations,
    components: api.elements,
  };
  const rows = (values: readonly unknown[]) =>
    '[\n' + values.map((row) => '  ' + JSON.stringify(row)).join(',\n') + '\n]';
  const base = new URL('../../www/content/reference/', import.meta.url);
  for (const [name, values] of Object.entries(records)) {
    await writeFile(new URL(name + '.json', base), rows(values) + '\n');
  }
  await writeFile(
    new URL('errors.json', base),
    `{\n"diagnostics": ${rows(errors.diagnostics)},\n"runtime": ${rows(errors.runtime)}\n}\n`,
  );
}

const { apiReference } = await import('../../www/app/data/reference.ts');
const { default: errorCodes } = await import('../../www/content/reference/errors.json', {
  with: { type: 'json' },
});
for (const [name, actual, expected] of [
  ['diagnostics', errorCodes.diagnostics, errors.diagnostics],
  ['runtime', errorCodes.runtime, errors.runtime],
  ['components', apiReference.elements, api.elements],
  ['packages', apiReference.packages, api.packages],
] as const) {
  assert.equal(actual.length, expected.length, name);
  for (const [index, item] of actual.entries()) {
    assert.ok(
      isDeepStrictEqual(item, expected[index]),
      `Reference drift in ${name} at index ${index}`,
    );
  }
}
emitSummary(
  `Reference matches ${api.packages.length} packages, ${api.elements.length} components and ${errors.diagnostics.length + errors.runtime.length} error records.`,
);
