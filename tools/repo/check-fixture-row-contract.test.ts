/**
 * Drift guard for the fixture-row contract (Alpha18 reducibility S0).
 *
 * The live-tree test is the fail-closed gate: every `@openelement/fixture-*`
 * descriptor step and every fixture command in the CI workflows must resolve to
 * an existing workspace package task. The synthetic tests pin the other
 * direction — a deleted task/package must be a violation, and a scan that reads
 * nothing must fail closed — so the guard cannot pass vacuously.
 */
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  auditFixtureRows,
  checkFixtureRowContract,
  descriptorFixtureRows,
  extractCiFixtureRows,
  type FixtureRowSource,
  type FixtureTaskPackage,
} from './check-fixture-row-contract.ts';

const REPO_ROOT = join(import.meta.dirname!, '..', '..');

const PACKAGES: readonly FixtureTaskPackage[] = [
  { name: '@openelement/fixture-alpha', tasks: ['build', 'gate'] },
  { name: '@openelement/fixture-beta', tasks: ['e2e:browsers', 'gate'] },
];

function fixtureRow(pkg: string, task: string): FixtureRowSource {
  return { label: `${pkg}#${task}`, pkg, task };
}

function dynamicRow(template: string, task: string): FixtureRowSource {
  return { label: `${template} ${task}`, pkg: null, template, task };
}

describe('auditing synthetic fixture rows', () => {
  test('resolved descriptor and CI rows produce no violation', () => {
    const report = auditFixtureRows(PACKAGES, {
      descriptor: [fixtureRow('@openelement/fixture-alpha', 'gate')],
      ci: [fixtureRow('@openelement/fixture-beta', 'e2e:browsers')],
    });
    expect(report.violations).toEqual([]);
    expect(report.descriptorRows).toBe(1);
    expect(report.ciCommands).toBe(1);
    expect(report.dynamicTemplates).toBe(0);
  });

  test('a descriptor row naming a deleted task fails closed', () => {
    const report = auditFixtureRows(PACKAGES, {
      descriptor: [
        fixtureRow('@openelement/fixture-alpha', 'gate'),
        fixtureRow('@openelement/fixture-alpha', 'snapshot:prototype'),
      ],
      ci: [fixtureRow('@openelement/fixture-beta', 'gate')],
    });
    expect(report.violations).toHaveLength(1);
    expect(report.violations[0]!.detail).toContain("declares no task 'snapshot:prototype'");
  });

  test('a CI command naming a package outside the workspace fails closed', () => {
    const report = auditFixtureRows(PACKAGES, {
      descriptor: [fixtureRow('@openelement/fixture-alpha', 'gate')],
      ci: [fixtureRow('@openelement/fixture-gamma', 'gate')],
    });
    expect(report.violations.map((violation) => violation.detail)).toEqual([
      "package '@openelement/fixture-gamma' is not a workspace member, so the step cannot dispatch",
    ]);
  });

  test('a dynamic filter template must run a task some fixture package declares', () => {
    const resolved = auditFixtureRows(PACKAGES, {
      descriptor: [fixtureRow('@openelement/fixture-alpha', 'gate')],
      ci: [dynamicRow('@openelement/fixture-$fixture', 'e2e:browsers')],
    });
    expect(resolved.violations).toEqual([]);
    expect(resolved.dynamicTemplates).toBe(1);

    const deletedTask = auditFixtureRows(PACKAGES, {
      descriptor: [fixtureRow('@openelement/fixture-alpha', 'gate')],
      ci: [dynamicRow('@openelement/fixture-$fixture', 'e2e:deleted')],
    });
    expect(deletedTask.violations).toHaveLength(1);
    expect(deletedTask.violations[0]!.detail).toContain('no fixture package declares');
  });

  test('reading no row at all fails closed instead of passing vacuously', () => {
    const report = auditFixtureRows(PACKAGES, { descriptor: [], ci: [] });
    expect(report.violations).toHaveLength(2);
    expect(report.violations.map((violation) => violation.label)).toEqual([
      'descriptor scan',
      'CI scan',
    ]);
  });
});

describe('extracting fixture commands from a workflow document', () => {
  test('reads plain, quoted and dynamic-template --filter commands', () => {
    const workflow = [
      'jobs:',
      '  e2e:',
      '    steps:',
      '      - name: Fixture gates',
      '        run: |',
      '          vp run --no-cache --fail-if-no-match --filter @openelement/fixture-alpha gate',
      '          vp run --no-cache --fail-if-no-match --filter @openelement/fixture-beta e2e:browsers \\',
      '      - name: Re-run failed fixture suite with traces',
      '        run: |',
      '          vp run --no-cache --fail-if-no-match --filter "@openelement/fixture-$fixture" e2e:browsers \\',
      '      - name: Non-fixture command',
      '        run: vp run --no-cache --fail-if-no-match --filter @openelement/www test',
      '',
    ].join('\n');
    const rows = extractCiFixtureRows('autoflow-ci.yml', workflow);
    expect(rows.map((row) => `${row.pkg ?? row.template}#${row.task}`)).toEqual([
      '@openelement/fixture-alpha#gate',
      '@openelement/fixture-beta#e2e:browsers',
      '@openelement/fixture-$fixture#e2e:browsers',
    ]);
    expect(rows[2]!.pkg).toBeNull();
  });

  test('an unreadable workflow document throws rather than yielding no rows', () => {
    expect(() => extractCiFixtureRows('broken.yml', 'jobs: [unclosed')).toThrow(/not valid YAML/);
  });
});

describe('the live fixture-row contract', () => {
  test('every descriptor fixture step and CI fixture command resolves', async () => {
    const report = await checkFixtureRowContract(REPO_ROOT);
    expect(report.violations).toEqual([]);
    // Non-vacuous reads: the three descriptors contribute 12 fixture steps and
    // the workflows contribute 14 static commands plus the one dynamic re-run
    // template (11 static in autoflow-ci + 3 in published-consumers). A count
    // change means the scan missed a surface or a row was changed.
    // Alpha18 fixtures-reducibility S3: router-base-path merged into
    // router-static-only (descriptor 13 -> 12; one autoflow-ci command retired
    // because the merged static-only gate runs the base-path build + proof).
    // S4: router-unocss-probe retired after its coverage moved to the packed
    // consumer leg (`consumer:packaged-unocss`) and the router unit suites
    // (11 static commands in autoflow-ci now).
    expect(report.descriptorRows).toBe(12);
    expect(report.ciCommands).toBe(15);
    expect(report.dynamicTemplates).toBe(1);
    expect(descriptorFixtureRows()).toHaveLength(report.descriptorRows);
  });
});
