import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { gte } from 'semver';
import { parse } from 'yaml';
import { expect, test } from 'vitest';

interface WorkflowStep {
  name?: string;
  id?: string;
  uses?: string;
  run?: string;
  if?: string;
  env?: Record<string, string>;
}

interface WorkflowJob {
  steps?: WorkflowStep[];
  permissions?: Record<string, string>;
  needs?: string | string[];
  if?: string;
  environment?: string;
  outputs?: Record<string, string>;
}

interface Workflow {
  env?: Record<string, string>;
  on?: {
    workflow_dispatch?: {
      inputs?: Record<string, { description?: string }>;
    };
  };
  jobs?: Record<string, WorkflowJob>;
}

const orosWorkflowUrl = new URL('../../.github/workflows/oros-release.yml', import.meta.url);
const frameworkWorkflowUrl = new URL(
  '../../.github/workflows/autoflow-release.yml',
  import.meta.url,
);

function parseWorkflow(url: URL): { source: string; workflow: Workflow } {
  const source = readFileSync(url, 'utf8');
  return { source, workflow: parse(source) as Workflow };
}

async function readManifest(url: URL): Promise<{ engines?: { node?: string } }> {
  return JSON.parse(await readFile(url, 'utf8'));
}

test('the Oros publish job installs an OIDC-capable pinned npm before publishing', () => {
  const { source, workflow } = parseWorkflow(orosWorkflowUrl);
  const pin = workflow.env?.RELEASE_NPM;
  expect(pin).toMatch(/^\d+\.\d+\.\d+$/);
  // npm trusted publishing requires npm >=11.5.0; 12.2.0 is the shared pin.
  expect(gte(pin!, '11.5.0')).toBe(true);
  expect(pin).toBe('12.2.0');
  expect(pin).toBe(parseWorkflow(frameworkWorkflowUrl).workflow.env?.RELEASE_NPM);

  const publish = workflow.jobs?.publish;
  expect(publish?.environment).toBe('openelement-release');
  expect(publish?.permissions).toEqual({ 'id-token': 'write', actions: 'read' });
  expect(publish?.if).toContain("inputs.operation == 'publish'");
  expect(publish?.if).toContain('inputs.expected_sha == github.sha');
  expect(publish?.if).toContain("needs.qualify.result == 'success'");

  const steps = publish?.steps ?? [];
  // No repository code runs with OIDC access: publish never checks out the repo.
  expect(steps.some((step) => step.uses?.startsWith('actions/checkout@'))).toBe(false);
  const setupIndex = steps.findIndex((step) => step.uses?.startsWith('actions/setup-node@'));
  const npmInstallIndex = steps.findIndex((step) => step.run?.includes('npm@$RELEASE_NPM'));
  const downloadIndex = steps.findIndex((step) =>
    step.uses?.startsWith('actions/download-artifact@'),
  );
  const publishIndex = steps.findIndex((step) => step.run?.includes('npm publish "$archive"'));
  expect(setupIndex).toBeGreaterThanOrEqual(0);
  expect(npmInstallIndex).toBeGreaterThan(setupIndex);
  expect(downloadIndex).toBeGreaterThan(npmInstallIndex);
  expect(publishIndex).toBeGreaterThan(npmInstallIndex);

  // Pinned npm installs without running package lifecycle scripts.
  const installStep = steps[npmInstallIndex]!;
  expect(installStep.run).toContain('npm install -g --ignore-scripts "npm@$RELEASE_NPM"');
  expect(installStep.run).not.toContain('secrets.');

  const publishStep = steps[publishIndex]!;
  expect(publishStep.env?.NPM_CONFIG_USERCONFIG).toBe('/dev/null');
  expect(publishStep.env?.NPM_CONFIG_REGISTRY).toBe('https://registry.npmjs.org/');
  // Node 22.23.4 bundles npm 10.9.9, which cannot OIDC-publish; fail closed
  // unless the pinned npm is the one on PATH.
  const versionCheck = 'test "$(npm --version)" = "$RELEASE_NPM"';
  expect(publishStep.run).toContain(versionCheck);
  expect(publishStep.run!.indexOf(versionCheck)).toBeLessThan(
    publishStep.run!.indexOf('npm publish "$archive"'),
  );
  expect(source).not.toMatch(/secrets\.|NODE_AUTH_TOKEN|_authToken|NPM_TOKEN/);
});

test('the Oros qualify smoke runs on the declared Node floor with strict engines', async () => {
  const manifest = await readManifest(new URL('../../oros/package.json', import.meta.url));
  expect(manifest.engines?.node).toBe('>=22.18');
  const floor = /^>=(\d+)\.(\d+)$/.exec(manifest.engines?.node ?? '');
  expect(floor).not.toBeNull();
  const floorMajorMinor = `${floor![1]}.${floor![2]}`;
  const floorVersion = `${floorMajorMinor}.0`;
  // cosmiconfig@10.0.1 (via @doc-kit/core) requires ^22.18 || >=24, so the
  // declared Oros floor must not fall below 22.18.
  expect(gte(floorVersion, '22.18.0')).toBe(true);
  const devNode = readFileSync(new URL('../../.node-version', import.meta.url), 'utf8').trim();
  expect(gte(devNode, floorVersion)).toBe(true);

  const { workflow } = parseWorkflow(orosWorkflowUrl);
  const smoke = (workflow.jobs?.qualify?.steps ?? []).find((step) =>
    step.run?.includes('tools/release/smoke-oros-tarball.mjs'),
  );
  expect(smoke?.run).toContain(
    `npm exec --yes --package=node@${floorVersion} -- node tools/release/smoke-oros-tarball.mjs "$OROS_TARBALL"`,
  );
  expect(smoke?.name).toContain(`Node ${floorMajorMinor}`);
  expect(smoke?.env?.OROS_TARBALL).toBe('${{ steps.stage.outputs.archive }}');
  expect(smoke?.if).toBeUndefined();

  // The 0.2.2 release notes must state the raised floor rather than leaving
  // the previous 22.12 claim as the only documented requirement.
  const changelog = await readFile(new URL('../../oros/CHANGELOG.md', import.meta.url), 'utf8');
  expect(changelog).toContain('`>=22.18`');
  expect(changelog).toContain('`--engine-strict`');
  expect(changelog).toContain('`>=22.12`');
});

test('the framework release workflow installs the pinned npm without scripts and asserts it before publish and repoint', () => {
  const { source, workflow } = parseWorkflow(frameworkWorkflowUrl);
  const release = workflow.jobs?.release;
  const repoint = workflow.jobs?.repoint;
  expect(release?.environment).toBe('openelement-release');
  expect(release?.permissions).toEqual({ contents: 'read', 'id-token': 'write' });
  expect(repoint?.environment).toBe('openelement-release');
  expect(repoint?.permissions).toEqual({ contents: 'read', 'id-token': 'write' });

  const releaseSteps = release?.steps ?? [];
  const repointSteps = repoint?.steps ?? [];
  for (const steps of [releaseSteps, repointSteps]) {
    const installs = steps.filter((step) => step.run?.includes('npm@$RELEASE_NPM'));
    expect(installs.length).toBeGreaterThan(0);
    for (const step of installs) {
      expect(step.run).toContain('npm install -g --ignore-scripts "npm@$RELEASE_NPM"');
      expect(step.run).not.toContain('npm install -g "npm@$RELEASE_NPM"');
      expect(step.run).not.toContain('secrets.');
    }
  }

  const versionCheck = 'test "$(npm --version)" = "$RELEASE_NPM"';
  const releasePublish = releaseSteps.find((step) => step.id === 'npm-publish');
  expect(releasePublish?.run).toContain(versionCheck);
  expect(releasePublish!.run!.indexOf(versionCheck)).toBeLessThan(
    releasePublish!.run!.indexOf('publish:npm'),
  );
  const repointWrite = repointSteps.find((step) => step.run?.includes('npm dist-tag add'));
  expect(repointWrite?.run).toContain(versionCheck);
  expect(repointWrite!.run!.indexOf(versionCheck)).toBeLessThan(
    repointWrite!.run!.indexOf('npm dist-tag add'),
  );
  expect(source).not.toMatch(/secrets\.|NODE_AUTH_TOKEN|_authToken|NPM_TOKEN/);

  const packagesInput = workflow.on?.workflow_dispatch?.inputs?.packages;
  expect(packagesInput?.description).toContain('"element,router"');
  expect(source).not.toContain('"router,ui"');
});

test('the Oros smoke install enforces engines and documents the element tarball accurately', async () => {
  const smokeSource = await readFile(new URL('./smoke-oros-tarball.mjs', import.meta.url), 'utf8');
  expect(smokeSource).toContain("'--engine-strict'");
  expect(smokeSource).toContain('local element candidate');
  expect(smokeSource).not.toMatch(/local offline check/i);

  const docs = await readFile(new URL('../../docs/release/oros.md', import.meta.url), 'utf8');
  // Oros's smoke and declared floor are 22.18; only the framework packages'
  // separate Node 22.12.0 floor may still be named.
  expect(docs).not.toContain('--package=node@22.12.0');
  expect(docs).not.toMatch(/Oros[^.]*22\.12/);
  expect(docs).toContain('22.18');
  expect(docs).toContain('--package=node@22.18.0');
  expect(docs).toContain('npm@12.2.0');
  expect(docs).toContain('npm 10.9.9');
  expect(docs).toContain('--engine-strict');
  // --element-tarball selects a local element candidate; the rest of the
  // dependency graph still resolves from the registry.
  expect(docs).not.toContain('offline check');
  expect(docs).not.toContain('local offline');
  expect(docs).toMatch(/local\s+element\s+candidate/i);
  expect(docs).not.toContain('publishes with OIDC unchanged');
});
