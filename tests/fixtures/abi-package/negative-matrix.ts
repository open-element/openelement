/**
 * The fail-closed matrix of the stock Router consumer (ADR-0189 split of
 * run-stock-consumer.ts): each row mutates ONE installed copy on top of an
 * un-mutated green control, builds through the STOCK build, and asserts the
 * coded diagnostic plus the "nothing emitted" half — plus the
 * reachability-bounded discovery row (an installed-but-unused broken package
 * never fails a build).
 *
 * The fresh-app and installed-copy plumbing lives in `stock-consumer-support.ts`
 * (shared with the A18-04 I3 style-delivery row set).
 */

import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  fail,
  failures,
  leafRow,
  mutateInstalledPackage,
  recordRow,
  restoreInstalledPackage,
  runStockBuild,
  writeFile,
  type MutationTarget,
  type StockApp,
} from './stock-consumer-support.ts';

// ─── fail-closed matrix ────────────────────────────────────────────────────

interface NegativeRow {
  readonly id: string;
  readonly expected: string;
  readonly mutate: () => void;
}

function negativeRows(app: StockApp): NegativeRow[] {
  const target: MutationTarget = {
    manifestFile: app.leafManifestFile,
    moduleFile: app.leafModuleFile,
  };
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
    {
      id: 'I2-negative-entry-shape',
      expected: 'OEIR_COMPONENT_PACKAGE_ENTRY_SHAPE',
      mutate: () => {
        mutateInstalledPackage(target, (mutate) => {
          mutate.moduleText((text) =>
            // A plain (unfrozen) object literal initializer: present but not the
            // frozen ABI v1 wrapper, which is ENTRY_SHAPE (ADR-0186 D-7
            // precedence: a non-object-literal initializer is ENTRY_MISSING).
            text.replace(
              'export const __oe_component_Leaf = Object.freeze({',
              'export const __oe_component_Leaf = {',
            ),
          );
        });
      },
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

export function runNegativeRows(app: StockApp, backup: string): void {
  for (const row of negativeRows(app)) {
    restoreInstalledPackage(app, backup);
    // Un-mutated green control first: the discrimination is only meaningful when
    // the copy builds before the single mutation.
    const control = runStockBuild(app.root);
    if (!control.ok) {
      recordRow(row.id, row.expected, 'green control failed', 'FAIL');
      fail(
        row.id,
        `the un-mutated installed copy did not build:\n${control.output.slice(0, 1500)}`,
      );
    }
    row.mutate();
    rmSync(join(app.root, 'dist'), { recursive: true, force: true });
    const outcome = runStockBuild(app.root);
    const codes = row.expected.length === 0 ? [] : [row.expected];
    const matched = codes.every((code) => outcome.output.includes(code));
    const emittedClient = existsSync(join(app.root, 'dist/client'));
    const htmlEmitted = existsSync(join(app.root, 'dist/index.html'));
    if (!outcome.ok && matched && !emittedClient && !htmlEmitted) {
      recordRow(row.id, row.expected, row.expected, 'PASS', 'build failed, nothing emitted');
    } else {
      recordRow(
        row.id,
        row.expected,
        outcome.ok ? 'build passed' : matched ? 'code matched but output emitted' : 'wrong/no code',
        'FAIL',
        outcome.output.replace(/\s+/g, ' ').slice(0, 600),
      );
      failures.push(
        `${row.id}: expected ${row.expected}; output: ${outcome.output.slice(0, 1200)}`,
      );
    }
  }
  restoreInstalledPackage(app, backup);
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
