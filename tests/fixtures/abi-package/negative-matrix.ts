/** Change one installed artifact per case and verify the Router refuses its build. */

import { cpSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  fail,
  failures,
  leafRow,
  must,
  mutateInstalledPackage,
  record,
  recordRow,
  restoreInstalledPackage,
  runStockBuild,
  writeFile,
  type MutationTarget,
  type StockApp,
} from './stock-consumer-support.ts';
import { assertStyleRepair } from './stock-style-delivery.ts';

// ─── fail-closed matrix ────────────────────────────────────────────────────

interface NegativeRow {
  readonly id: string;
  readonly expected: string;
  readonly mutate: () => void;
  readonly diagnosticFragments?: readonly string[];
}

function negativeRows(app: StockApp): NegativeRow[] {
  const target: MutationTarget = {
    manifestFile: app.leafManifestFile,
    moduleFile: app.leafModuleFile,
  };
  const runtime = join(app.root, 'node_modules/@openelement/element');
  const nestedRuntime = join(app.leafKitRoot, 'node_modules/@openelement/element');
  const moduleRow = (
    id: string,
    expected: string,
    change: (text: string) => string,
  ): NegativeRow => ({
    id,
    expected,
    mutate: () => mutateInstalledPackage(target, (mutate) => mutate.moduleText(change)),
  });
  return [
    {
      id: 'I2-negative-manifest-missing',
      expected: 'OE_PACKAGE_COMPONENT_MANIFEST_MISSING',
      mutate: () => {
        mutateInstalledPackage(target, (mutate) => {
          mutate.manifestRaw('export const unrelated = 1;\n');
        });
      },
    },
    {
      id: 'I2-negative-entry-witness',
      expected: 'OEIR_COMPONENT_PACKAGE_ENTRY_MISSING',
      mutate: () => {
        mutateInstalledPackage(target, (mutate) => {
          mutate.manifest((manifest) => {
            leafRow(manifest).entry = '__oe_component_Absent';
          });
        });
      },
    },
    ...(
      [
        [
          'unfrozen-entry',
          (entry: string) => entry.replace('Object.freeze({', '{').replace(/\}\);$/, '};'),
        ],
        ['noncallable-phase', (entry: string) => entry.replace('mount: Leaf__mount', 'mount: 0')],
        [
          'extra-phase',
          (entry: string) => entry.replace('ssr: Leaf__ssr,', 'ssr: Leaf__ssr, setup: Leaf__ssr,'),
        ],
        ['mutable-entry', (entry: string) => entry.replace('export const', 'export let')],
      ] as const
    ).map(([id, change]) =>
      moduleRow(id, 'OEIR_COMPONENT_PACKAGE_ENTRY_SHAPE', (text) => {
        const entry = /^export const __oe_component_Leaf = Object\.freeze\(\{[\s\S]*?^\}\);/m;
        return text.replace(entry, change);
      }),
    ),
    ...[
      'for (Leaf__mount of []) {}',
      'for (Leaf__mount in {}) {}',
      'for (Object.freeze of []) {}',
    ].map((loop) =>
      moduleRow(loop, 'OEIR_COMPONENT_PACKAGE_ENTRY_SHAPE', (text) => `${loop}\n${text}`),
    ),
    moduleRow('missing-artifact-phase', 'OEIR_COMPONENT_PACKAGE_ENTRY_MISSING', (text) =>
      text.replace('  ssr: Leaf__ssr,\n', ''),
    ),
    moduleRow(
      'server-only-browser-edge',
      'OE_CLIENT_BUILD_BROWSER_ENTRY_SERVER_ONLY',
      (text) => `import '@openelement/protocol/server-only';\n${text}`,
    ),
    {
      id: 'duplicate-element-runtime',
      expected: 'OE_CLIENT_BUILD_ELEMENT_RUNTIME_DUPLICATE_COPY',
      mutate: () => cpSync(runtime, nestedRuntime, { recursive: true, dereference: true }),
      diagnosticFragments: [
        runtime,
        nestedRuntime,
        `imported by ${join(app.leafKitRoot, 'dist')}/`,
      ],
    },
    {
      id: 'I2-negative-schema',
      expected: 'OEIR_COMPONENT_PACKAGE_SCHEMA_UNSUPPORTED',
      mutate: () => {
        mutateInstalledPackage(target, (mutate) => {
          mutate.manifest((manifest) => {
            manifest.schemaVersion = 99;
          });
        });
      },
    },
    {
      id: 'I2-negative-abi',
      expected: 'OEIR_COMPONENT_PACKAGE_ABI_UNSUPPORTED',
      mutate: () => {
        mutateInstalledPackage(target, (mutate) => {
          mutate.manifest((manifest) => {
            manifest.abiVersion = 2;
          });
        });
      },
    },
    {
      id: 'I2-negative-runtime',
      expected: 'OEIR_COMPONENT_PACKAGE_RUNTIME_MISMATCH',
      mutate: () => {
        mutateInstalledPackage(target, (mutate) => {
          mutate.manifest((manifest) => {
            (manifest.runtime as Record<string, unknown>).version = '0.0.0-not-this-build';
          });
        });
      },
    },
    {
      id: 'I2-negative-phase-set',
      expected: 'OEIR_COMPONENT_PACKAGE_PHASE_UNSUPPORTED',
      mutate: () => {
        mutateInstalledPackage(target, (mutate) => {
          mutate.manifest((manifest) => {
            leafRow(manifest).phases = ['mount', 'claim'];
          });
        });
      },
    },
    {
      id: 'I2-negative-stale-identity',
      expected: 'OEIR_COMPONENT_PACKAGE_MANIFEST_INVALID',
      mutate: () => {
        mutateInstalledPackage(target, (mutate) => {
          mutate.manifest((manifest) => {
            manifest.packageVersion = '9.9.9';
          });
        });
      },
    },
    {
      id: 'I2-negative-row-artifact-disagreement',
      expected: 'OEIR_COMPONENT_PACKAGE_MANIFEST_INVALID',
      mutate: () => {
        mutateInstalledPackage(target, (mutate) => {
          mutate.manifest((manifest) => {
            leafRow(manifest).module = '@acme/leaf-kit/other';
          });
        });
      },
    },
    {
      id: 'I2-negative-style-missing',
      expected: 'OE_PACKAGE_COMPONENT_STYLES_MISSING',
      mutate: () => {
        rmSync(app.leafStyleFile, { force: true });
      },
    },
  ];
}

async function assertPackedStyleRecovery(
  app: StockApp,
  output: string,
  reportFile: string,
  expected: string,
  errorsPage: string,
  args: string[],
): Promise<void> {
  const require = createRequire(join(app.root, 'package.json'));
  const parser = pathToFileURL(require.resolve('@openelement/protocol/diagnostics'));
  const { parseDiagnosticReport }: typeof import('../../../packages/protocol/src/diagnostics.ts') =
    await import(parser.href);
  function readReport(stderr: string) {
    const lines = stderr
      .split('\n')
      .filter(
        (line) => line.trimStart().startsWith('{') && line.includes('openelement.diagnostics/1'),
      );
    if (!existsSync(reportFile)) {
      must(lines.length === 0, 'the CLI wrote diagnostics to stderr without a file');
      return undefined;
    }
    must(lines.length === 1, 'expected one machine-readable CLI diagnostics line');
    const report = parseDiagnosticReport(readFileSync(reportFile, 'utf8'));
    const streamed = parseDiagnosticReport(lines[0]!);
    must(
      JSON.stringify(streamed) === JSON.stringify(report),
      'CLI diagnostics line and file differ',
    );
    return report;
  }

  const report = readReport(output);
  must(report !== undefined, 'the missing stylesheet failure produced no diagnostics report');
  const error = report.diagnostics.find(
    (item) => item.code === expected && item.severity === 'error',
  );
  must(!report.ok && error !== undefined, `packed CLI did not report ${expected} as an error`);
  const guidance = `${error.message} ${error.hint ?? ''}`;
  must(
    guidance.includes('./styles/leaf.css') &&
      /add (?:the|this) (?:file|sheet).*tarball/i.test(guidance),
    'packed diagnostics must identify the missing stylesheet and tell the producer to ship it',
  );
  must(
    readFileSync(errorsPage, 'utf8').includes(`id="${error.code}"`),
    `the candidate errors page has no /errors#${error.code}`,
  );
  record(
    'Packed CLI diagnostics',
    `${error.code} parsed from stderr and file; candidate /errors#${error.code} exists`,
  );

  rmSync(reportFile);
  const repaired = readReport(assertStyleRepair(app, args));
  must(
    repaired === undefined ||
      (repaired.ok && repaired.diagnostics.every((item) => item.code !== expected)),
    `the repaired build still reports ${expected}`,
  );
}

export async function runNegativeRows(
  app: StockApp,
  backup: string,
  errorsPage: string,
): Promise<void> {
  for (const row of negativeRows(app)) {
    restoreInstalledPackage(app, backup);
    try {
      row.mutate();
      const dist = join(app.root, 'dist');
      const publicDist = join(app.root, 'dist-public');
      rmSync(dist, { recursive: true, force: true });
      rmSync(publicDist, { recursive: true, force: true });
      const reportFile =
        row.id === 'I2-negative-style-missing'
          ? join(app.root, 'abi-diagnostic-report.json')
          : undefined;
      const args =
        reportFile === undefined ? [] : ['--diagnostics=json', `--diagnostics-file=${reportFile}`];
      const outcome = runStockBuild(app.root, args);
      const published =
        ['client', 'index.html'].some((name) => existsSync(join(dist, name))) ||
        existsSync(publicDist);
      const diagnostic = outcome.output.replaceAll('\\', '/');
      const matched =
        diagnostic.includes(row.expected) &&
        (row.diagnosticFragments ?? []).every((part) =>
          diagnostic.includes(part.replaceAll('\\', '/')),
        );
      if (!outcome.ok && matched && !published) {
        if (reportFile !== undefined) {
          await assertPackedStyleRecovery(
            app,
            outcome.stderr,
            reportFile,
            row.expected,
            errorsPage,
            args,
          );
        }
        recordRow(row.id, row.expected, row.expected, 'PASS', 'build refused before publication');
      } else {
        const report =
          outcome.stderr.split('\n').find((line) => line.includes(row.expected)) ??
          outcome.output.slice(-1200);
        recordRow(
          row.id,
          row.expected,
          outcome.ok ? 'build passed' : published ? 'output published' : 'wrong diagnostic',
          'FAIL',
          report.trim(),
        );
        failures.push(`${row.id}: expected ${row.expected}; output: ${report}`);
      }
    } finally {
      restoreInstalledPackage(app, backup);
    }
  }
}

/** A package installed but never composed must never be read nor fail the build. */
export function assertUnusedBrokenPackageRow(app: StockApp): void {
  const badRoot = join(app.root, 'node_modules/@bad/unused-kit');
  writeFile(
    join(badRoot, 'package.json'),
    JSON.stringify({
      name: '@bad/unused-kit',
      version: '1.0.0',
      type: 'module',
      exports: { './leaf': './dist/leaf.js', './manifest': './dist/manifest.js' },
    }),
  );
  writeFile(
    join(badRoot, 'dist/leaf.js'),
    'export const __oe_component_Broken = Object.freeze({});\n',
  );
  writeFile(
    join(badRoot, 'dist/manifest.js'),
    'export const componentManifest = { bogus: true };\n',
  );
  try {
    rmSync(join(app.root, 'dist'), { recursive: true, force: true });
    const outcome = runStockBuild(app.root);
    if (!outcome.ok) {
      recordRow('I2-unused-bad-package', 'build passes', 'build failed', 'FAIL');
      fail(
        'I2-unused-bad-package',
        `an installed but uncomposed package failed the build:\n${outcome.output.slice(0, 1500)}`,
      );
    }
    recordRow(
      'I2-unused-bad-package',
      'build passes',
      'build passes',
      'PASS',
      '@bad/unused-kit is installed with a broken manifest but nothing imports it',
    );
  } finally {
    rmSync(badRoot, { recursive: true, force: true });
  }
}
