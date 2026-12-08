import { chmod, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import {
  ACTIONS_DIR,
  checkToolchainPins,
  discoverWorkflowSources,
  extractToolchainPins,
  satisfiesEngineFloor,
  verifyRepositoryPins,
  WORKFLOW_DIR,
  type ToolchainPinSources,
} from './check-toolchain-pins.ts';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

function sources(overrides: Partial<ToolchainPinSources> = {}): ToolchainPinSources {
  return {
    nodeVersionFile: '24.18.0\n',
    packageJson: {
      packageManager: 'pnpm@12.8.1',
      engines: { node: '>=24.2' },
      devDependencies: { playwright: '1.59.1', '@playwright/test': '1.59.1' },
    },
    lockfile: ['  playwright@1.59.1: {}', "  '@playwright/test@1.59.1': {}"].join('\n'),
    dockerfile: [
      'ARG NODE_IMAGE=node:24.18.0-bookworm-slim',
      'ARG NODE_VERSION=24.18.0',
      'ARG PNPM_VERSION=12.8.1',
      'ARG PLAYWRIGHT_VERSION=1.59.1',
    ].join('\n'),
    workflows: [
      {
        path: 'ci.yml',
        text: "node-version: '24'\npnpm@12.8.1\n./node_modules/.bin/playwright install chromium",
      },
      {
        path: 'setup.yml',
        text: 'node-version-file: .node-version\nnpm install -g pnpm@12.8.1',
      },
    ],
    readme: 'Node.js 24.18.0, pnpm 12.8.1, Playwright 1.59.1 — the fixed qualification toolchain.',
    ...overrides,
  };
}

function failures(overrides: Partial<ToolchainPinSources> = {}): string[] {
  return checkToolchainPins(extractToolchainPins(sources(overrides)));
}

test('toolchain pins: a coherent repository has no drift', () => {
  expect(failures()).toEqual([]);
});

test('toolchain pins: the checked-out repository itself carries no drift', async () => {
  // Live half of REL-04: the fixtures above prove the audit's rules, but only
  // this reads .node-version, the real package.json/pnpm-lock.yaml, the
  // Dockerfile, the workflows/action and the README together. It rides the
  // existing tools vitest project (the same automatic path as every other
  // tools test), so a drift in the repository fails the normal test gate
  // without adding a CI job or changing the qualification gate counts.
  const { pins, failures: drift } = await verifyRepositoryPins(repoRoot);
  expect(drift, drift.join('\n')).toEqual([]);
  expect(pins.nodeVersion).toMatch(/^\d+\.\d+\.\d+$/u);
  expect(pins.workflows.length).toBeGreaterThan(0);
  expect(pins.workflows.some((workflow) => workflow.usesNodeVersionFile)).toEqual(true);

  // S6-07 consumer form: the audit reads EVERY CI workflow, not a hard-coded
  // subset. These three workflows were added after the original four-path list
  // and used to be audited by nobody.
  const auditedPaths = pins.workflows.map((workflow) => workflow.path);
  for (const path of [
    '.github/workflows/alpha18-windows-gate.yml',
    '.github/workflows/cloudflare-pages-discovery.yml',
    '.github/workflows/codeql.yml',
  ]) {
    expect(auditedPaths, `${path} must be audited`).toContain(path);
  }
  // The discovered set is the directory listing: same file count, no extras.
  const discovered = (await readdir(join(repoRoot, WORKFLOW_DIR), { withFileTypes: true }))
    .filter((entry) => entry.isFile() && /\.ya?ml$/u.test(entry.name))
    .map((entry) => `${WORKFLOW_DIR}/${entry.name}`)
    .sort();
  const auditedWorkflows = auditedPaths
    .filter((path) => path.startsWith(`${WORKFLOW_DIR}/`))
    .sort();
  expect(auditedWorkflows).toEqual(discovered);

  // Composite actions are CI surfaces too. `install-browsers` was added after
  // the original four-path list, and the audited action set must be the whole
  // directory listing — not merely at least one action — or discovery can
  // regress to skipping an action while every assertion stays green.
  expect(auditedPaths).toContain('.github/actions/install-browsers/action.yml');
  const discoveredActions: string[] = [];
  for (const entry of await readdir(join(repoRoot, ACTIONS_DIR), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const files = await readdir(join(repoRoot, ACTIONS_DIR, entry.name), { withFileTypes: true });
    for (const file of files) {
      if (file.isFile() && (file.name === 'action.yml' || file.name === 'action.yaml')) {
        discoveredActions.push(`${ACTIONS_DIR}/${entry.name}/${file.name}`);
      }
    }
  }
  const auditedActions = auditedPaths.filter((path) => path.startsWith(`${ACTIONS_DIR}/`)).sort();
  expect(auditedActions).toEqual(discoveredActions.sort());
});

test('toolchain pins: workflow discovery reads the whole .github tree', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-toolchain-pins-'));
  try {
    await mkdir(join(root, WORKFLOW_DIR), { recursive: true });
    await mkdir(join(root, ACTIONS_DIR, 'setup-node-workspace'), { recursive: true });
    await mkdir(join(root, ACTIONS_DIR, 'install-browsers'), { recursive: true });
    await writeFile(join(root, WORKFLOW_DIR, 'ci.yml'), "node-version: '24'\n");
    await writeFile(join(root, WORKFLOW_DIR, 'release.yaml'), 'pnpm@12.8.1\n');
    await writeFile(join(root, WORKFLOW_DIR, 'notes.txt'), 'not a workflow\n');
    await writeFile(
      join(root, ACTIONS_DIR, 'setup-node-workspace', 'action.yml'),
      'node-version-file: .node-version\n',
    );
    // Both composite-action spellings are audited; a helper file beside the
    // action and a stray file in the actions root are not.
    await writeFile(
      join(root, ACTIONS_DIR, 'install-browsers', 'action.yaml'),
      'npx --yes playwright@1.59.1 install chromium\n',
    );
    await writeFile(join(root, ACTIONS_DIR, 'install-browsers', 'run-attempt.js'), '// helper\n');
    await writeFile(join(root, ACTIONS_DIR, 'README.md'), 'not an action\n');
    const sources = await discoverWorkflowSources(root);
    expect(sources.map(({ path }) => path)).toEqual([
      '.github/actions/install-browsers/action.yaml',
      '.github/actions/setup-node-workspace/action.yml',
      '.github/workflows/ci.yml',
      '.github/workflows/release.yaml',
    ]);
    expect(sources.find(({ path }) => path.endsWith('release.yaml'))?.text).toContain(
      'pnpm@12.8.1',
    );
    expect(
      sources.find(({ path }) => path.endsWith('install-browsers/action.yaml'))?.text,
    ).toContain('playwright@1.59.1');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('toolchain pins: discovery refuses a vacuous or missing workspace CI tree', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-toolchain-pins-empty-'));
  try {
    await expect(discoverWorkflowSources(root)).rejects.toThrow('is missing');
    await mkdir(join(root, WORKFLOW_DIR), { recursive: true });
    await expect(discoverWorkflowSources(root)).rejects.toThrow('refusing a vacuous pin audit');
    // A composite action alone must not satisfy the workflow requirement.
    await mkdir(join(root, ACTIONS_DIR, 'setup'), { recursive: true });
    await writeFile(
      join(root, ACTIONS_DIR, 'setup', 'action.yml'),
      'node-version-file: .node-version\n',
    );
    await expect(discoverWorkflowSources(root)).rejects.toThrow('refusing a vacuous pin audit');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('toolchain pins: an unreadable composite action file fails closed', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-toolchain-pins-unreadable-action-'));
  try {
    await mkdir(join(root, WORKFLOW_DIR), { recursive: true });
    await writeFile(join(root, WORKFLOW_DIR, 'ci.yml'), "node-version: '24'\n");
    // A directory in place of the action file is a non-ENOENT read error on
    // every platform — including root and Windows, where a chmod probe cannot
    // produce EACCES. Discovery must rethrow it, never skip the action.
    await mkdir(join(root, ACTIONS_DIR, 'broken', 'action.yml'), { recursive: true });
    await expect(discoverWorkflowSources(root)).rejects.toThrow(
      /EISDIR|illegal operation on a directory|is a directory/u,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test.skipIf(process.getuid?.() === 0 || process.platform === 'win32')(
  'toolchain pins: a permission-denied composite action file fails closed',
  async () => {
    // chmod 0 is meaningless to root and to Windows; the guard is skipped there
    // rather than asserting a failure mode the platform cannot produce.
    const root = await mkdtemp(join(tmpdir(), 'oe-toolchain-pins-denied-action-'));
    try {
      await mkdir(join(root, WORKFLOW_DIR), { recursive: true });
      await writeFile(join(root, WORKFLOW_DIR, 'ci.yml'), "node-version: '24'\n");
      const actionDir = join(root, ACTIONS_DIR, 'blocked');
      await mkdir(actionDir, { recursive: true });
      const actionFile = join(actionDir, 'action.yml');
      await writeFile(actionFile, 'node-version-file: .node-version\n');
      await chmod(actionFile, 0o000);
      try {
        await expect(discoverWorkflowSources(root)).rejects.toThrow(/EACCES|permission denied/u);
      } finally {
        // Restore the mode so the temporary directory can be cleaned up.
        await chmod(actionFile, 0o644);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

test('toolchain pins: the Dockerfile must carry the repository pins', () => {
  const drifted = failures({
    dockerfile: [
      'ARG NODE_IMAGE=node:24.17.0-bookworm-slim',
      'ARG NODE_VERSION=24.17.0',
      'ARG PNPM_VERSION=12.7.0',
      'ARG PLAYWRIGHT_VERSION=1.58.0',
    ].join('\n'),
  });
  expect(drifted.join('\n')).toContain(
    "Dockerfile ARG NODE_VERSION '24.17.0' != .node-version '24.18.0'",
  );
  expect(drifted.join('\n')).toContain("Dockerfile ARG PNPM_VERSION '12.7.0'");
  expect(drifted.join('\n')).toContain('ARG PLAYWRIGHT_VERSION');
});

test('toolchain pins: an engine floor the pinned node does not satisfy fails', () => {
  const drifted = failures({
    packageJson: {
      packageManager: 'pnpm@12.8.1',
      engines: { node: '>=24.19' },
      devDependencies: { playwright: '1.59.1', '@playwright/test': '1.59.1' },
    },
  });
  expect(drifted.join('\n')).toContain('is not satisfied by 24.18.0');
  expect(satisfiesEngineFloor('24.18.0', '>=24.2')).toEqual(true);
  expect(satisfiesEngineFloor('24.18.0', '>=24.18')).toEqual(true);
  expect(satisfiesEngineFloor('24.18.0', '>=24.19')).toEqual(false);
  expect(satisfiesEngineFloor('23.0.0', '>=24.2')).toEqual(false);
});

test('toolchain pins: playwright and @playwright/test must be pinned equal', () => {
  const drifted = failures({
    packageJson: {
      packageManager: 'pnpm@12.8.1',
      engines: { node: '>=24.2' },
      devDependencies: { playwright: '1.59.1', '@playwright/test': '1.58.0' },
    },
  });
  expect(drifted.join('\n')).toContain('must be the same version');
});

test('toolchain pins: a CI workflow node major or pnpm pin must match', () => {
  const drifted = failures({
    workflows: [
      { path: 'ci.yml', text: "node-version: '22'\npnpm@12.7.0" },
      { path: 'setup.yml', text: 'node-version-file: .node-version' },
    ],
  });
  expect(drifted.join('\n')).toContain("ci.yml: node-version '22' is not the pinned major 24");
  expect(drifted.join('\n')).toContain('ci.yml: pnpm@12.7.0 != packageManager pnpm@12.8.1');
});

test('toolchain pins: .node-version must be the workflow source of truth', () => {
  const drifted = failures({
    workflows: [{ path: 'ci.yml', text: "node-version: '24'" }],
  });
  expect(drifted.join('\n')).toContain('.node-version is not referenced by any workflow');
});

test('toolchain pins: workflows must not install Playwright ad hoc', () => {
  const drifted = failures({
    workflows: [
      {
        path: 'ci.yml',
        text: "node-version: '24'\nnode-version-file: .node-version\nnpx --yes playwright@1.59.1 install chromium",
      },
    ],
  });
  expect(drifted.join('\n')).toContain('installs Playwright ad hoc');
});

test('toolchain pins: the lockfile must resolve both Playwright packages', () => {
  const drifted = failures({ lockfile: 'lockfileVersion: 9.0' });
  expect(drifted.join('\n')).toContain('does not resolve playwright@1.59.1');
  expect(drifted.join('\n')).toContain("does not resolve '@playwright/test@1.59.1'");
});

test('toolchain pins: the toolchain README must name the pins', () => {
  const drifted = failures({ readme: 'A README that does not name the pins.' });
  expect(drifted.join('\n')).toContain('README.md does not name the pinned node version 24.18.0');
  expect(drifted.join('\n')).toContain('README.md does not name the pinned pnpm version 12.8.1');
  expect(drifted.join('\n')).toContain(
    'README.md does not name the pinned Playwright version 1.59.1',
  );
});
