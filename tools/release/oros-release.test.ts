import { cp, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { inc } from 'semver';
import { expect, test } from 'vitest';
import { prereleaseChannel } from '../lib/version.ts';
import { OROS_DIR, PACKAGE_VERSION } from '../lib/release-roster.ts';
import { dryRunOros } from './oros-dry-run.ts';

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import {
  evaluateJob,
  jobOf,
  loadWorkflow,
  repoRoot,
  stepOf,
} from '../repo/release-publish-intent-model.ts';

const { doc } = loadWorkflow(join(repoRoot, '.github/workflows/oros-release.yml'));
const qualify = jobOf(doc, 'qualify');
const publish = jobOf(doc, 'publish');

test('only a successful, explicit main dispatch can reach protected Oros OIDC', () => {
  expect(Object.keys(doc.on!)).toEqual(['workflow_dispatch']);
  expect(doc.on!.workflow_dispatch).toMatchObject({
    inputs: { operation: { default: 'dry-run' } },
  });
  expect(qualify.permissions).not.toHaveProperty('id-token');
  expect(publish.permissions).toEqual({ 'id-token': 'write', actions: 'read' });
  expect(publish.environment).toBe('openelement-release');
  expect(qualify.steps?.some((step) => step.run?.includes('verify-publish-ci.ts'))).toBe(true);
  const context = {
    'github.event_name': 'workflow_dispatch',
    'github.repository': 'open-element/openelement',
    'github.ref': 'refs/heads/main',
    'inputs.operation': 'publish',
    'inputs.expected_sha': 'abc',
    'github.sha': 'abc',
    'needs.qualify.result': 'success',
  };
  expect(evaluateJob(publish, context)).toBe(true);
  for (const key of Object.keys(context))
    expect(evaluateJob(publish, { ...context, [key]: 'wrong' })).toBe(false);
});

test.skipIf(process.platform === 'win32')(
  'protected shell checks the exact bytes before any upload and verifies provenance',
  () => {
    const cwd = mkdtempSync(join(tmpdir(), 'oros-approval-'));
    try {
      mkdirSync(join(cwd, 'candidate'));
      const archive = './candidate/openelement-oros-1.2.3.tgz';
      writeFileSync(join(cwd, archive), 'qualified');
      const env = {
        OPERATION: 'publish',
        INPUT_VERSION: '1.2.3',
        INPUT_TAG: 'latest',
        GITHUB_SHA: 'abc',
        EXPECTED_SHA: 'abc',
        PUBLISHED: 'false',
        EXPECTED_INTEGRITY: 'sha512-' + createHash('sha512').update('qualified').digest('base64'),
        GITHUB_STEP_SUMMARY: 'summary',
        ACTIONS_ID_TOKEN_REQUEST_URL: 'mock',
        ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'mock',
      };
      // Never invoke git or npm. All registry reads, writes and waits are Bash functions.
      const script = `
      git() { echo abc; }
      sleep() { :; }
      npm() {
        case "$1:$3" in
          publish:--access) echo "mock $*" ;;
          view:dist.integrity) echo "$EXPECTED_INTEGRITY" ;;
          view:dist-tags.latest) echo "$INPUT_VERSION" ;;
          view:dist.attestations.provenance.predicateType) echo "$PROVENANCE" ;;
          *) exit 1 ;;
        esac
      }
      ${stepOf(publish, 'Verify qualified bytes').run}
    `;
      const run = (changes: NodeJS.ProcessEnv = {}) =>
        execFileSync('bash', ['-eo', 'pipefail', '-c', script], {
          cwd,
          encoding: 'utf8',
          env: { ...env, PROVENANCE: 'https://slsa.dev/provenance/v1', ...changes },
        });
      expect(run()).toContain(
        `mock publish ${archive} --access public --tag latest --ignore-scripts --provenance`,
      );
      expect(run({ PUBLISHED: 'true' })).not.toContain('mock publish');
      expect(() => run({ PROVENANCE: '' })).toThrow();
      for (const mismatch of [
        { GITHUB_SHA: 'other', EXPECTED_SHA: 'other' },
        { OPERATION: 'dry-run' },
        { PUBLISHED: '' },
        { ACTIONS_ID_TOKEN_REQUEST_URL: '' },
      ]) {
        expect(() => run(mismatch)).toThrow();
      }
      writeFileSync(join(cwd, archive), 'replaced');
      expect(() => run()).toThrow();
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  },
);

test('Oros prepares a patch and a coincident version without a framework checkout', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oros-release-'));
  const source = resolve(import.meta.dirname, '../..', OROS_DIR);
  const dir = join(root, OROS_DIR);
  try {
    await cp(source, dir, {
      recursive: true,
      filter: (path) => basename(path) !== 'node_modules' && !path.endsWith('.tgz'),
    });
    await symlink(join(source, 'node_modules'), join(dir, 'node_modules'), 'junction');
    const manifest = join(dir, 'package.json');
    const pkg = JSON.parse(await readFile(manifest, 'utf8'));
    for (const version of [inc(pkg.version.split('-')[0], 'patch')!, PACKAGE_VERSION]) {
      await writeFile(manifest, JSON.stringify({ ...pkg, version }));
      const changelog = join(dir, 'CHANGELOG.md');
      const history = '\n## 0.0.1\nOld release notes';
      await writeFile(changelog, `## ${version}\n  \n${history}`);
      await expect(dryRunOros(root)).rejects.toThrow('CHANGELOG.md');
      await writeFile(changelog, `## ${version}\r\n\r\nUpdated examples.${history}`);
      const dispatch = {
        GITHUB_OUTPUT: join(root, 'output-' + version),
        OPERATION: 'dry-run',
        INPUT_VERSION: version,
        INPUT_TAG: prereleaseChannel(version) ?? 'latest',
      };
      for (const mismatch of [
        { INPUT_TAG: 'wrong' },
        { INPUT_VERSION: '0.0.0-invalid' },
        { OPERATION: '' },
      ]) {
        await expect(dryRunOros(root, { ...dispatch, ...mismatch })).rejects.toThrow(
          'explicit Oros',
        );
      }
      const receipt = await dryRunOros(root, dispatch);
      const output = await readFile(dispatch.GITHUB_OUTPUT, 'utf8');
      expect(output).toContain('integrity=' + receipt.integrity);
      expect(output).toContain('published=false');
      expect(receipt).toMatchObject({
        name: pkg.name,
        version,
        integrity: expect.stringMatching(/^sha512-/),
      });
      if (version !== PACKAGE_VERSION) expect(receipt.tag).toBe('latest');
      if (version?.startsWith('1.0.0-alpha.')) expect(receipt.tag).toBe('alpha');
    }
    await writeFile(join(dir, 'CHANGELOG.md'), '');
    await expect(dryRunOros(root)).rejects.toThrow('CHANGELOG.md');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30000);
