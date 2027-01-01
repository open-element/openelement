/**
 * B4-11 — `oe doctor` agent-first health contract.
 *
 * Covers the `openelement.doctor/1` schema, Node floor (including the
 * `@openelement/oros` 22.18 floor), installed package version alignment,
 * optional peer readiness (including conditional Lit), conventions, deprecated
 * sidecar counting, route/component diagnostics and strict exit semantics.
 */
import { afterEach, expect, test } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { diagnoseProject, evaluateNodeVersion, versionAtLeast } from '../src/cli/doctor.ts';

const REPO_ROOT = join(import.meta.dirname!, '..', '..', '..');
const CLI_BIN = join(REPO_ROOT, 'packages', 'router', 'src', 'cli', 'cli.ts');
const cleanup: string[] = [];

afterEach(async () => {
  for (const dir of cleanup.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function createProject(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'oe-doctor-'));
  cleanup.push(root);
  for (const [relative, content] of Object.entries(files)) {
    const target = join(root, relative);
    await mkdir(join(target, '..'), { recursive: true });
    await writeFile(target, content, 'utf8');
  }
  return root;
}

function installPackageFiles(name: string, version: string): Record<string, string> {
  return {
    [`node_modules/${name}/package.json`]: JSON.stringify({ name, version }),
  };
}

function healthyProjectFiles(): Record<string, string> {
  return {
    'package.json': JSON.stringify({
      name: 'doctor-fixture',
      private: true,
      type: 'module',
      dependencies: {
        '@openelement/element': '1.0.0-beta.3',
        '@openelement/router': '1.0.0-beta.3',
      },
    }),
    'vite.config.ts': `import { openElement } from '@openelement/router/vite';
export default { plugins: [...openElement()] };
`,
    'app/components/counter-card.tsx': `import { signal } from '@openelement/element';
export default function CounterCard() {
  const count = signal(0);
  return <button type="button" onClick={() => count.value++}>{count.value}</button>;
}
`,
    'app/routes/index.tsx': `export default function HomePage() { return <main>home</main>; }\n`,
    ...installPackageFiles('@openelement/element', '1.0.0-beta.3'),
    ...installPackageFiles('@openelement/router', '1.0.0-beta.3'),
    ...installPackageFiles('vite', '8.1.7'),
    ...installPackageFiles('typescript', '6.0.3'),
    ...installPackageFiles('postcss', '8.5.34'),
  };
}

interface CliRun {
  code: number;
  stdout: string;
  stderr: string;
}

async function runCli(
  args: readonly string[],
  cwd: string,
  options: { readonly keepStdinOpen?: boolean } = {},
): Promise<CliRun> {
  const child = spawn(process.execPath, [CLI_BIN, ...args], { cwd });
  if (!options.keepStdinOpen) child.stdin?.end();
  const [out, err] = await Promise.all([
    Array.fromAsync(child.stdout),
    Array.fromAsync(child.stderr),
  ]);
  const code = await new Promise<number>((resolve) => {
    child.once('exit', (value) => resolve(value ?? -1));
  });
  return {
    code,
    stdout: Buffer.concat(out).toString(),
    stderr: Buffer.concat(err).toString(),
  };
}

function assertDiagnosticEnvelope(value: unknown): void {
  const diagnostic = value as Record<string, unknown>;
  expect(diagnostic).toHaveProperty('code');
  expect(diagnostic).toHaveProperty('severity');
  expect(diagnostic).toHaveProperty('loc');
  expect(diagnostic).toHaveProperty('reason');
  expect(diagnostic).toHaveProperty('fix');
  expect(['error', 'warning', 'info']).toContain(diagnostic.severity);
  const loc = diagnostic.loc as Record<string, unknown>;
  expect(loc).toHaveProperty('file');
  expect(loc).toHaveProperty('line');
  expect(loc).toHaveProperty('column');
  expect(typeof diagnostic.reason).toBe('string');
  expect((diagnostic.reason as string).length).toBeGreaterThan(0);
  expect(typeof diagnostic.fix).toBe('string');
  expect((diagnostic.fix as string).length).toBeGreaterThan(0);
}

test('doctor --json reports a healthy project with the stable doctor/1 schema', async () => {
  const root = await createProject(healthyProjectFiles());
  const run = await runCli(['doctor', '--json'], root);
  expect(run.code, run.stderr).toBe(0);
  expect(run.stderr).toBe('');
  const report = JSON.parse(run.stdout) as {
    schemaVersion: string;
    ok: boolean;
    strict: boolean;
    project: Record<string, unknown>;
    checks: Array<{ id: string; status: string; details?: Record<string, unknown> }>;
    diagnostics: unknown[];
    warnings: unknown[];
    summary: { passed: number; warnings: number; errors: number };
  };
  expect(report.schemaVersion).toBe('openelement.doctor/1');
  expect(report.ok).toBe(true);
  expect(report.strict).toBe(false);
  expect(report.diagnostics).toEqual([]);
  expect(report.warnings).toEqual([]);
  expect(report.summary.errors).toBe(0);
  expect(report.summary.warnings).toBe(0);
  expect(report.summary.passed).toBeGreaterThanOrEqual(4);
  const checks = new Map(report.checks.map((check) => [check.id, check]));
  for (const id of [
    'node',
    'packages',
    'peers',
    'conventions',
    'sidecars',
    'routes',
    'components',
  ]) {
    expect(checks.has(id), id).toBe(true);
  }
  expect(checks.get('node')).toMatchObject({
    status: 'pass',
    details: { required: '22.12.0', orosInstalled: false },
  });
  expect(checks.get('packages')).toMatchObject({
    status: 'pass',
    details: { aligned: true },
  });
  expect(checks.get('peers')).toMatchObject({ status: 'pass' });
  expect(checks.get('conventions')).toMatchObject({ status: 'pass' });
  expect(checks.get('sidecars')).toMatchObject({
    status: 'pass',
    details: { count: 0 },
  });

  const human = await runCli(['doctor'], root);
  expect(human.code, human.stderr).toBe(0);
  expect(human.stdout).toContain('OpenElement doctor');
  expect(human.stdout).toContain('✓ node');
  expect(human.stdout).toContain('Doctor: ');
  expect(human.stdout).toContain('healthy');
});

test('doctor reports deprecated sidecars with count, codemod hint and --strict failure', async () => {
  const root = await createProject({
    ...healthyProjectFiles(),
    'app/components/legacy-card.tsx': `export const openElement = { root: 'light', hydrate: 'idle' };
export default function LegacyCard() {
  return <p>legacy</p>;
}
`,
  });
  const run = await runCli(['doctor', '--json'], root);
  expect(run.code, run.stderr).toBe(0);
  const report = JSON.parse(run.stdout) as {
    ok: boolean;
    checks: Array<{
      id: string;
      status: string;
      message: string;
      details?: Record<string, unknown>;
    }>;
    diagnostics: unknown[];
    warnings: unknown[];
    summary: { warnings: number; errors: number };
  };
  expect(report.ok).toBe(true);
  expect(report.summary.errors).toBe(0);
  expect(report.summary.warnings).toBeGreaterThanOrEqual(1);
  const sidecars = report.checks.find((check) => check.id === 'sidecars')!;
  expect(sidecars.status).toBe('warn');
  expect(sidecars.details).toMatchObject({
    count: 1,
    files: ['app/components/legacy-card.tsx'],
  });
  expect(sidecars.message).toContain('codemod');
  expect(report.warnings).toHaveLength(1);
  assertDiagnosticEnvelope(report.warnings[0]);
  expect(report.warnings[0]).toMatchObject({
    code: 'OEC9051',
    severity: 'warning',
    loc: {
      file: expect.stringContaining('legacy-card.tsx'),
      line: 1,
      column: expect.any(Number),
    },
  });
  expect((report.warnings[0] as { reason: string }).reason).toContain('deprecated');
  expect((report.warnings[0] as { fix: string }).fix).toContain('codemod');
  for (const diagnostic of report.diagnostics as unknown[]) assertDiagnosticEnvelope(diagnostic);
  expect(
    (report.diagnostics as Array<{ code: string }>).some(
      (diagnostic) => diagnostic.code === 'OEC9051',
    ),
  ).toBe(true);

  const strict = await runCli(['doctor', '--json', '--strict'], root);
  expect(strict.code).toBe(1);
  const strictReport = JSON.parse(strict.stdout) as { ok: boolean; strict: boolean };
  expect(strictReport.strict).toBe(true);
  expect(strictReport.ok).toBe(false);

  const human = await runCli(['doctor'], root);
  expect(human.stdout).toContain('OEC9051');
  expect(human.stdout).toContain('codemod');
});

test('doctor exits non-zero on installed element/router version mismatch', async () => {
  const root = await createProject({
    ...healthyProjectFiles(),
    ...installPackageFiles('@openelement/element', '1.0.0-beta.2'),
  });
  const run = await runCli(['doctor', '--json'], root);
  expect(run.code).toBe(1);
  const report = JSON.parse(run.stdout) as {
    ok: boolean;
    checks: Array<{ id: string; status: string }>;
    diagnostics: unknown[];
    summary: { errors: number };
  };
  expect(report.ok).toBe(false);
  expect(report.summary.errors).toBeGreaterThanOrEqual(1);
  expect(report.checks.find((check) => check.id === 'packages')?.status).toBe('fail');
  const mismatch = (report.diagnostics as Array<Record<string, unknown>>).find(
    (diagnostic) => diagnostic.code === 'OE_DOCTOR_VERSION_MISMATCH',
  );
  expect(mismatch).toBeDefined();
  assertDiagnosticEnvelope(mismatch);
  expect(mismatch).toMatchObject({
    code: 'OE_DOCTOR_VERSION_MISMATCH',
    severity: 'error',
    loc: { file: 'package.json', line: 1, column: 1 },
  });
  expect(String(mismatch!.reason)).toContain('1.0.0-beta.2');
  expect(String(mismatch!.reason)).toContain('1.0.0-beta.3');
  expect(String(mismatch!.fix)).toContain('1.0.0-beta.3');
});

test('doctor reports optional peer readiness and conditional Lit usage as warnings', async () => {
  const root = await createProject({
    ...healthyProjectFiles(),
    'app/components/lit-card.tsx': `import { LitElement, html } from 'lit';
export default class LitCard extends LitElement {
  render() { return html\`<p>lit</p>\`; }
}
`,
  });
  // Remove optional peers from the fixture.
  await rm(join(root, 'node_modules/vite'), { recursive: true, force: true });
  await rm(join(root, 'node_modules/typescript'), { recursive: true, force: true });
  await rm(join(root, 'node_modules/postcss'), { recursive: true, force: true });
  const run = await runCli(['doctor', '--json'], root);
  expect(run.code, run.stderr).toBe(0);
  const report = JSON.parse(run.stdout) as {
    ok: boolean;
    checks: Array<{ id: string; status: string; details?: Record<string, unknown> }>;
    diagnostics: unknown[];
    warnings: Array<Record<string, unknown>>;
  };
  expect(report.ok).toBe(true);
  const peers = report.checks.find((check) => check.id === 'peers')!;
  expect(peers.status).toBe('warn');
  expect(peers.details).toMatchObject({ litUsed: true });
  const codes = report.warnings.map((warning) => warning.code);
  expect(codes).toContain('OE_DOCTOR_PEER_MISSING');
  expect(codes).toContain('OE_DOCTOR_LIT_MISSING');
  const peerWarnings = report.warnings.filter(
    (warning) => warning.code === 'OE_DOCTOR_PEER_MISSING',
  );
  expect(peerWarnings.some((warning) => String(warning.reason).includes('vite'))).toBe(true);
  expect(peerWarnings.some((warning) => String(warning.reason).includes('typescript'))).toBe(true);
  expect(peerWarnings.some((warning) => String(warning.reason).includes('postcss'))).toBe(true);
  const litWarning = report.warnings.find((warning) => warning.code === 'OE_DOCTOR_LIT_MISSING')!;
  expect(litWarning.severity).toBe('warning');
  expect(String(litWarning.reason)).toContain('lit');
  assertDiagnosticEnvelope(litWarning);
  const strict = await runCli(['doctor', '--json', '--strict'], root);
  expect(strict.code).toBe(1);
});

test('doctor exports the Node floor evaluation including the @openelement/oros 22.18 floor', async () => {
  expect(versionAtLeast('22.12.0', '22.12.0')).toBe(true);
  expect(versionAtLeast('22.12.0-rc.1', '22.12.0')).toBe(true);
  expect(versionAtLeast('24.18.0', '22.12.0')).toBe(true);
  expect(versionAtLeast('22.11.9', '22.12.0')).toBe(false);
  expect(versionAtLeast('22.17.9', '22.18.0')).toBe(false);
  expect(evaluateNodeVersion('22.12.0', { orosInstalled: false })).toEqual({
    ok: true,
    current: '22.12.0',
    required: '22.12.0',
    orosInstalled: false,
  });
  expect(evaluateNodeVersion('22.15.0', { orosInstalled: true })).toMatchObject({
    ok: false,
    required: '22.18.0',
  });
  expect(evaluateNodeVersion('22.18.0', { orosInstalled: true }).ok).toBe(true);

  const root = await createProject({
    ...healthyProjectFiles(),
    'package.json': JSON.stringify({
      name: 'doctor-oros',
      private: true,
      type: 'module',
      dependencies: {
        '@openelement/element': '1.0.0-beta.3',
        '@openelement/router': '1.0.0-beta.3',
        '@openelement/oros': '1.0.0-beta.3',
      },
    }),
    ...installPackageFiles('@openelement/oros', '1.0.0-beta.3'),
  });
  const oldHost = await diagnoseProject({ root, nodeVersion: '22.15.0' });
  expect(oldHost.ok).toBe(false);
  const nodeDiagnostic = oldHost.diagnostics.find(
    (diagnostic) => diagnostic.code === 'OE_DOCTOR_NODE_VERSION',
  );
  expect(nodeDiagnostic).toBeDefined();
  expect(nodeDiagnostic!.severity).toBe('error');
  expect(nodeDiagnostic!.reason).toContain('22.18.0');
  expect(nodeDiagnostic!.fix).toContain('22.18.0');
  expect(oldHost.checks.find((check) => check.id === 'node')).toMatchObject({
    status: 'fail',
    details: { required: '22.18.0', orosInstalled: true },
  });

  const supportedHost = await diagnoseProject({ root, nodeVersion: '22.18.1' });
  expect(supportedHost.checks.find((check) => check.id === 'node')).toMatchObject({
    status: 'pass',
  });
});

test('doctor exits non-zero on broken component and broken route scan diagnostics', async () => {
  const componentRoot = await createProject({
    ...healthyProjectFiles(),
    'app/components/bad-spread.tsx': `export default function BadSpread() {
  const hidden = getProps();
  return <div {...hidden}>x</div>;
}
declare function getProps(): Record<string, unknown>;
`,
  });
  const componentRun = await runCli(['doctor', '--json'], componentRoot);
  expect(componentRun.code).toBe(1);
  const componentReport = JSON.parse(componentRun.stdout) as {
    ok: boolean;
    checks: Array<{ id: string; status: string }>;
    diagnostics: unknown[];
  };
  expect(componentReport.ok).toBe(false);
  expect(componentReport.checks.find((check) => check.id === 'components')?.status).toBe('fail');
  const componentDiagnostic = (componentReport.diagnostics as Array<Record<string, unknown>>).find(
    (diagnostic) => diagnostic.code === 'OEC9050',
  );
  expect(componentDiagnostic).toBeDefined();
  assertDiagnosticEnvelope(componentDiagnostic);
  expect(componentDiagnostic).toMatchObject({
    severity: 'error',
    loc: {
      file: expect.stringContaining('bad-spread.tsx'),
      line: 3,
      column: expect.any(Number),
    },
  });

  const routeRoot = await createProject({
    ...healthyProjectFiles(),
    'app/routes/broken.tsx': `export function NotDefault() { return <p>broken</p>; }\n`,
  });
  const routeRun = await runCli(['doctor', '--json'], routeRoot);
  expect(routeRun.code).toBe(1);
  const routeReport = JSON.parse(routeRun.stdout) as {
    ok: boolean;
    checks: Array<{ id: string; status: string }>;
    diagnostics: unknown[];
  };
  expect(routeReport.ok).toBe(false);
  expect(routeReport.checks.find((check) => check.id === 'routes')?.status).toBe('fail');
  const routeDiagnostic = (routeReport.diagnostics as Array<Record<string, unknown>>).find(
    (diagnostic) => diagnostic.code === 'OE-ROUTE-001',
  );
  expect(routeDiagnostic).toBeDefined();
  assertDiagnosticEnvelope(routeDiagnostic);
  expect(
    String(routeDiagnostic!.loc && (routeDiagnostic!.loc as { file: unknown }).file),
  ).toContain('broken.tsx');
  expect(String(routeDiagnostic!.fix)).toContain('default');
});

test('doctor --json never waits on stdin under non-TTY input', async () => {
  const root = await createProject(healthyProjectFiles());
  const run = await Promise.race([
    runCli(['doctor', '--json'], root, { keepStdinOpen: true }),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('oe doctor hung waiting for stdin')), 15_000),
    ),
  ]);
  expect(run.code, run.stderr).toBe(0);
  expect(JSON.parse(run.stdout)).toHaveProperty('schemaVersion', 'openelement.doctor/1');
});

test('doctor reports convention health issues without hanging', async () => {
  const missingConfigRoot = await createProject(healthyProjectFiles());
  await rm(join(missingConfigRoot, 'vite.config.ts'), { force: true });
  const missingConfigRun = await runCli(['doctor', '--json'], missingConfigRoot);
  expect(missingConfigRun.code).toBe(1);
  const missingConfigReport = JSON.parse(missingConfigRun.stdout) as {
    ok: boolean;
    diagnostics: Array<Record<string, unknown>>;
  };
  expect(missingConfigReport.ok).toBe(false);
  expect(
    missingConfigReport.diagnostics.some((item) => item.code === 'OE_DOCTOR_VITE_CONFIG_MISSING'),
  ).toBe(true);

  const invalidConfigRoot = await createProject({
    ...healthyProjectFiles(),
    'vite.config.ts': `export default { plugins: [openElement(\n`,
  });
  const invalidRun = await runCli(['doctor', '--json'], invalidConfigRoot);
  expect(invalidRun.code).toBe(1);
  const invalidReport = JSON.parse(invalidRun.stdout) as {
    diagnostics: Array<Record<string, unknown>>;
  };
  expect(invalidReport.diagnostics.some((item) => item.code === 'OE_DOCTOR_CONFIG_INVALID')).toBe(
    true,
  );

  const noPluginRoot = await createProject({
    ...healthyProjectFiles(),
    'vite.config.ts': `export default { plugins: [] };\n`,
  });
  const noPluginRun = await runCli(['doctor', '--json'], noPluginRoot);
  expect(noPluginRun.code, noPluginRun.stderr).toBe(0);
  const noPluginReport = JSON.parse(noPluginRun.stdout) as {
    diagnostics: Array<Record<string, unknown>>;
  };
  expect(
    noPluginReport.diagnostics.some((item) => item.code === 'OE_DOCTOR_CONFIG_NO_OPENELEMENT'),
  ).toBe(true);
});
