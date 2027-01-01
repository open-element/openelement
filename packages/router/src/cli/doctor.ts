/**
 * `oe doctor [--json] [--strict]` — read-only project health checks
 * (ADR-0207 §9).
 *
 * Checks the Node floor (raising it to 22.18.0 when `@openelement/oros` is
 * installed), installed framework package versions and alignment, optional
 * peer readiness (`vite`, `typescript`, `postcss`, and `lit` when the Lit
 * adapter is used), Vite config / directory conventions, deprecated
 * `openElement` sidecars, and the canonical route/component scan diagnostics.
 *
 * Diagnostic entries use the same `openelement.diagnostics/1` envelope as
 * `oe explain`: `{ code, severity, loc, reason, fix }`.
 */

import process from 'node:process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { installedPackageManifest } from '@openelement/compiler/internal/package-identity';
import { MINIMUM_NODE_VERSION } from './node-version.ts';
import {
  DOCTOR_SCHEMA_VERSION,
  cliDiagnostic,
  dedupeCliDiagnostics,
  formatDiagnosticLine,
  partitionDiagnostics,
  type CliDiagnostic,
} from './diagnostics.ts';
import {
  analyzeProjectComponents,
  createImportLivenessResolver,
  loadBuildLedgerContext,
  loadProjectContext,
  relativePosix,
  scanProjectRoutes,
  type ProjectContext,
} from './project-analysis.ts';

/** Node floor for projects installing the Oros template package. */
export const OROS_MINIMUM_NODE_VERSION = '22.18.0' as const;

export interface DoctorCheck {
  readonly id: 'node' | 'packages' | 'peers' | 'conventions' | 'sidecars' | 'routes' | 'components';
  readonly status: 'pass' | 'warn' | 'fail' | 'skip';
  readonly message: string;
  readonly details?: Record<string, unknown>;
}

export interface DoctorReport {
  readonly schemaVersion: typeof DOCTOR_SCHEMA_VERSION;
  readonly ok: boolean;
  readonly strict: boolean;
  readonly project: {
    readonly root: string;
    readonly configFile: string | null;
    readonly routesDir: string;
    readonly componentsDir: string;
  };
  readonly checks: readonly DoctorCheck[];
  readonly diagnostics: readonly CliDiagnostic[];
  readonly warnings: readonly CliDiagnostic[];
  readonly notices: readonly CliDiagnostic[];
  readonly summary: {
    readonly passed: number;
    readonly warnings: number;
    readonly errors: number;
  };
}

export interface DoctorOptions {
  readonly root?: string;
  readonly strict?: boolean;
  /** Test seam for the host Node version; defaults to process.versions.node. */
  readonly nodeVersion?: string;
}

interface VersionParts {
  readonly parts: readonly number[];
}

function versionParts(version: string): VersionParts | null {
  const match = /^v?(\d+)\.(\d+)(?:\.(\d+))?/.exec(version.trim());
  if (match === null) return null;
  return { parts: [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)] };
}

/** True when `actual` satisfies `minimum` (prerelease suffixes are ignored). */
export function versionAtLeast(actual: string, minimum: string): boolean {
  const actualParts = versionParts(actual);
  const minimumParts = versionParts(minimum);
  if (actualParts === null || minimumParts === null) return false;
  for (let index = 0; index < 3; index += 1) {
    const left = actualParts.parts[index] ?? 0;
    const right = minimumParts.parts[index] ?? 0;
    if (left !== right) return left > right;
  }
  return true;
}

export interface NodeVersionEvaluation {
  readonly ok: boolean;
  readonly current: string;
  readonly required: string;
  readonly orosInstalled: boolean;
}

/** Evaluate the runtime Node version against the required floor. */
export function evaluateNodeVersion(
  version: string,
  options: { readonly orosInstalled: boolean },
): NodeVersionEvaluation {
  const required = options.orosInstalled ? OROS_MINIMUM_NODE_VERSION : MINIMUM_NODE_VERSION;
  return {
    ok: versionAtLeast(version, required),
    current: version,
    required,
    orosInstalled: options.orosInstalled,
  };
}

function installedVersion(root: string, packageName: string): string | null {
  return installedPackageManifest(root, packageName)?.version ?? null;
}

function packageSpecified(context: ProjectContext, packageName: string): boolean {
  if (context.packageJson === null) return false;
  return (
    context.packageJson.dependencies[packageName] !== undefined ||
    context.packageJson.devDependencies[packageName] !== undefined ||
    context.packageJson.peerDependencies[packageName] !== undefined
  );
}

function declaredPackageVersion(context: ProjectContext, packageName: string): string | null {
  if (context.packageJson === null) return null;
  const raw =
    context.packageJson.dependencies[packageName] ??
    context.packageJson.devDependencies[packageName] ??
    context.packageJson.peerDependencies[packageName];
  if (typeof raw !== 'string') return null;
  const trimmed = raw
    .trim()
    .replace(/^(?:[~^<>=]+|v)+/, '')
    .trim();
  return /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(trimmed) ? trimmed : null;
}

function collectSourceFiles(directory: string, output: string[], depth = 0): void {
  if (depth > 8) return;
  let entries: string[];
  try {
    entries = readdirSync(directory);
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.startsWith('.') || entry === 'node_modules' || entry === 'dist') continue;
    const full = join(directory, entry);
    let stat;
    try {
      stat = statSync(full);
    } catch {
      continue;
    }
    if (stat.isDirectory()) {
      collectSourceFiles(full, output, depth + 1);
      continue;
    }
    if (/\.[cm]?[jt]sx?$/i.test(entry)) output.push(full);
  }
}

function detectLitUsage(context: ProjectContext): boolean {
  const litPattern =
    /(?:from|import)\s*['"](?:lit(?:\/[^'"]*)?|@lit-labs\/[^'"]+|@lit\/[^'"]+|@openelement\/router\/lit)['"]/;
  if (context.configText !== null && litPattern.test(context.configText)) return true;
  const files: string[] = [];
  collectSourceFiles(context.routesDirAbs, files);
  collectSourceFiles(context.componentsDirAbs, files);
  for (const file of files) {
    try {
      if (litPattern.test(readFileSync(file, 'utf8'))) return true;
    } catch {
      // Unreadable source files are reported by the component/route scan.
    }
  }
  return false;
}

function nodeCheck(
  context: ProjectContext,
  options: DoctorOptions,
): { readonly check: DoctorCheck; readonly diagnostic: CliDiagnostic | null } {
  const orosInstalled =
    installedVersion(context.root, '@openelement/oros') !== null ||
    packageSpecified(context, '@openelement/oros');
  const version = options.nodeVersion ?? process.versions.node;
  const evaluation = evaluateNodeVersion(version, { orosInstalled });
  if (evaluation.ok) {
    return {
      check: {
        id: 'node',
        status: 'pass',
        message: `Node.js v${version} satisfies >=${evaluation.required}${orosInstalled ? ' (@openelement/oros installed)' : ''}`,
        details: { current: version, required: evaluation.required, orosInstalled },
      },
      diagnostic: null,
    };
  }
  const diagnostic = cliDiagnostic({
    code: 'OE_DOCTOR_NODE_VERSION',
    severity: 'error',
    file: null,
    line: null,
    column: null,
    reason:
      `Node.js v${version} is below the required ${evaluation.required}` +
      `${orosInstalled ? ' for projects installing @openelement/oros' : ''}.`,
    fix: `Install Node.js ${evaluation.required} or newer (https://nodejs.org/en/download) and re-run oe doctor.`,
  });
  return {
    check: {
      id: 'node',
      status: 'fail',
      message: `Node.js v${version} is below the required ${evaluation.required}`,
      details: { current: version, required: evaluation.required, orosInstalled },
    },
    diagnostic,
  };
}

function packageChecks(context: ProjectContext): {
  readonly check: DoctorCheck;
  readonly diagnostics: readonly CliDiagnostic[];
} {
  const installedElement = installedVersion(context.root, '@openelement/element');
  const installedRouter = installedVersion(context.root, '@openelement/router');
  const element = installedElement ?? declaredPackageVersion(context, '@openelement/element');
  const router = installedRouter ?? declaredPackageVersion(context, '@openelement/router');
  const diagnostics: CliDiagnostic[] = [];
  const packageFile = 'package.json';
  if (installedElement === null) {
    diagnostics.push(
      cliDiagnostic({
        code: 'OE_DOCTOR_PACKAGE_MISSING',
        severity: 'warning',
        file: packageFile,
        reason: '@openelement/element is not installed in this project.',
        fix: 'Install the OpenElement packages: npm install @openelement/element @openelement/router.',
      }),
    );
  }
  if (installedRouter === null) {
    diagnostics.push(
      cliDiagnostic({
        code: 'OE_DOCTOR_PACKAGE_MISSING',
        severity: 'warning',
        file: packageFile,
        reason: '@openelement/router is not installed in this project.',
        fix: 'Install the OpenElement packages: npm install @openelement/element @openelement/router.',
      }),
    );
  }
  if (element !== null && router !== null && element !== router) {
    diagnostics.push(
      cliDiagnostic({
        code: 'OE_DOCTOR_VERSION_MISMATCH',
        severity: 'error',
        file: packageFile,
        reason:
          `@openelement/element@${element} and @openelement/router@${router} are not aligned; ` +
          'the three-package line must share one version.',
        fix: `Install matching versions (for example npm install @openelement/element@${router} @openelement/router@${router}).`,
      }),
    );
    return {
      check: {
        id: 'packages',
        status: 'fail',
        message: `Version mismatch: @openelement/element@${element} vs @openelement/router@${router}`,
        details: { element, router, aligned: false },
      },
      diagnostics,
    };
  }
  const missing =
    installedElement === null || installedRouter === null || element === null || router === null;
  const missingInstalled = installedElement === null || installedRouter === null;
  return {
    check: {
      id: 'packages',
      status: missing ? 'warn' : 'pass',
      message:
        !missingInstalled && element !== null && router !== null
          ? `@openelement/element@${element}, @openelement/router@${router} (aligned)`
          : `Not installed: ${[
              installedElement === null ? '@openelement/element' : null,
              installedRouter === null ? '@openelement/router' : null,
            ]
              .filter((entry): entry is string => entry !== null)
              .join(
                ', ',
              )}${element !== null && router !== null ? ` (declared ${element} / ${router})` : ''}`,
      details: {
        element:
          element === null
            ? { installed: false, version: null }
            : { installed: installedElement !== null, version: element },
        router:
          router === null
            ? { installed: false, version: null }
            : { installed: installedRouter !== null, version: router },
        aligned: element !== null && router !== null && element === router,
      },
    },
    diagnostics,
  };
}

function peerChecks(context: ProjectContext): {
  readonly check: DoctorCheck;
  readonly diagnostics: readonly CliDiagnostic[];
} {
  const diagnostics: CliDiagnostic[] = [];
  const peers: Array<{
    readonly name: string;
    readonly severity: 'warning' | 'error';
    readonly hint: string;
  }> = [
    {
      name: 'vite',
      severity: 'warning',
      hint: 'Install vite (npm install -D vite) so oe dev and oe build can run.',
    },
    {
      name: 'typescript',
      severity: 'warning',
      hint: 'Install typescript (npm install -D typescript) for compiler type analysis.',
    },
    {
      name: 'postcss',
      severity: 'warning',
      hint: 'Install postcss (npm install -D postcss) when components ship authored CSS.',
    },
  ];
  const litUsed = detectLitUsage(context);
  if (litUsed) {
    peers.push({
      name: 'lit',
      severity: 'warning',
      hint: 'Install the Lit adapter peers (npm install lit @lit-labs/ssr @lit-labs/ssr-client).',
    });
  }
  const details: Record<string, unknown>[] = [];
  let missingAny = false;
  for (const peer of peers) {
    const version = installedVersion(context.root, peer.name);
    details.push({
      name: peer.name,
      installed: version !== null,
      version,
      required: peer.name === 'lit' && litUsed,
    });
    if (version !== null) continue;
    missingAny = true;
    diagnostics.push(
      cliDiagnostic({
        code: peer.name === 'lit' ? 'OE_DOCTOR_LIT_MISSING' : 'OE_DOCTOR_PEER_MISSING',
        severity: peer.severity,
        file: 'package.json',
        reason:
          peer.name === 'lit'
            ? 'The Lit adapter is used in this project, but the optional peer "lit" is not installed.'
            : `Optional peer "${peer.name}" is not installed in this project.`,
        fix: peer.hint,
      }),
    );
  }
  return {
    check: {
      id: 'peers',
      status: missingAny ? 'warn' : 'pass',
      message: missingAny
        ? `Missing optional peer(s): ${details
            .filter((entry) => entry.installed === false)
            .map((entry) => String(entry.name))
            .join(', ')}`
        : `Optional peers ready: ${details.map((entry) => String(entry.name)).join(', ')}`,
      details: { peers: details, litUsed },
    },
    diagnostics,
  };
}

function conventionChecks(context: ProjectContext): {
  readonly check: DoctorCheck;
  readonly diagnostics: readonly CliDiagnostic[];
} {
  const diagnostics: CliDiagnostic[] = [];
  let status: DoctorCheck['status'] = 'pass';
  const parts: string[] = [];
  if (context.configFile === null) {
    status = 'fail';
    parts.push('vite.config missing');
    diagnostics.push(
      cliDiagnostic({
        code: 'OE_DOCTOR_VITE_CONFIG_MISSING',
        severity: 'error',
        file: 'vite.config.ts',
        reason: 'No vite.config.ts/js found in the project root.',
        fix: 'Create vite.config.ts exporting defineConfig({ plugins: [...openElement()] }).',
      }),
    );
  } else {
    const configFile = context.configFileRelative ?? context.configFile;
    if (context.configSyntaxErrors.length > 0) {
      status = 'fail';
      parts.push(`${configFile} has syntax error(s)`);
      for (const syntaxError of context.configSyntaxErrors) {
        diagnostics.push(
          cliDiagnostic({
            code: 'OE_DOCTOR_CONFIG_INVALID',
            severity: 'error',
            file: configFile,
            line: syntaxError.line,
            column: syntaxError.column,
            reason: syntaxError.message,
            fix: 'Fix the syntax error in the Vite config file and re-run oe doctor.',
          }),
        );
      }
    }
    if (!context.configOpenElement) {
      if (status === 'pass') status = 'warn';
      parts.push(`${configFile} does not call openElement()`);
      diagnostics.push(
        cliDiagnostic({
          code: 'OE_DOCTOR_CONFIG_NO_OPENELEMENT',
          severity: 'warning',
          file: configFile,
          reason: `${configFile} does not call openElement() from "@openelement/router/vite".`,
          fix: 'Add openElement() to the Vite config plugins array.',
        }),
      );
    } else {
      parts.push(configFile);
    }
  }
  const routesPresent = existsSync(context.routesDirAbs);
  const componentsPresent = existsSync(context.componentsDirAbs);
  if (!routesPresent) {
    if (status === 'pass') status = 'warn';
    parts.push(`routes dir missing (${context.routesDir})`);
    // The canonical route scanner reports OE_SCAN_ROUTES_DIR_MISSING.
  } else {
    parts.push(`routes=${context.routesDir}`);
  }
  if (!componentsPresent) {
    if (status === 'pass') status = 'warn';
    parts.push(`components dir missing (${context.componentsDir})`);
    diagnostics.push(
      cliDiagnostic({
        code: 'OE_DOCTOR_COMPONENTS_DIR_MISSING',
        severity: 'warning',
        file: context.componentsDir,
        reason: `The components directory "${context.componentsDir}" does not exist.`,
        fix: 'Create app/components/ for components or configure componentsDir/islandsDir in vite.config.ts.',
      }),
    );
  } else {
    parts.push(`components=${context.componentsDir}`);
  }
  return {
    check: {
      id: 'conventions',
      status,
      message: parts.join('; '),
      details: {
        configFile: context.configFileRelative,
        openElement: context.configOpenElement,
        routesDir: context.routesDir,
        routesPresent,
        componentsDir: context.componentsDir,
        componentsPresent,
      },
    },
    diagnostics,
  };
}

/** Run all read-only doctor checks for the project. */
export async function diagnoseProject(options: DoctorOptions = {}): Promise<DoctorReport> {
  const context = loadProjectContext(options.root ?? process.cwd());
  const strict = options.strict === true;
  const checks: DoctorCheck[] = [];
  const allDiagnostics: CliDiagnostic[] = [];

  const node = nodeCheck(context, options);
  checks.push(node.check);
  if (node.diagnostic !== null) allDiagnostics.push(node.diagnostic);

  const packages = packageChecks(context);
  checks.push(packages.check);
  allDiagnostics.push(...packages.diagnostics);

  const peers = peerChecks(context);
  checks.push(peers.check);
  allDiagnostics.push(...peers.diagnostics);

  const conventions = conventionChecks(context);
  checks.push(conventions.check);
  allDiagnostics.push(...conventions.diagnostics);

  const resolver = createImportLivenessResolver();
  const ledger = loadBuildLedgerContext(context.root);
  const components = await analyzeProjectComponents(context, { resolver, ledger });
  allDiagnostics.push(...components.diagnostics, ...components.warnings);
  const componentErrors = partitionDiagnostics(components.diagnostics).diagnostics.length;
  const componentWarnings = partitionDiagnostics(components.warnings).warnings.length;
  const sidecarFileSet = new Set(
    components.reports.filter((report) => report.sidecar).map((report) => report.relativeFile),
  );
  for (const warning of components.warnings) {
    if (warning.code !== 'OEC9051' || warning.loc.file === null) continue;
    sidecarFileSet.add(relativePosix(context.root, warning.loc.file));
  }
  const sidecarFiles = [...sidecarFileSet].sort();
  if (sidecarFiles.length > 0) {
    checks.push({
      id: 'sidecars',
      status: 'warn',
      message: `${sidecarFiles.length} deprecated openElement sidecar(s) found; remove them and run the Beta 4 codemod (ADR-0207).`,
      details: { count: sidecarFiles.length, files: sidecarFiles },
    });
  } else {
    checks.push({
      id: 'sidecars',
      status: 'pass',
      message: 'No deprecated openElement sidecars found.',
      details: { count: 0, files: [] },
    });
  }

  const routeOutcome = await scanProjectRoutes(context);
  allDiagnostics.push(...routeOutcome.diagnostics);
  const routeDiagnostics = partitionDiagnostics(routeOutcome.diagnostics);
  checks.push({
    id: 'routes',
    status:
      routeOutcome.error !== null ? 'fail' : routeDiagnostics.warnings.length > 0 ? 'warn' : 'pass',
    message:
      routeOutcome.error !== null
        ? `Route scan failed with ${routeOutcome.error.code}`
        : `${routeOutcome.routes.length} route(s) scanned, ${routeDiagnostics.warnings.length} warning(s)`,
    details: {
      count: routeOutcome.routes.length,
      warnings: routeDiagnostics.warnings.length,
      error: routeOutcome.error?.code ?? null,
    },
  });

  const liveCount = components.reports.filter((report) => report.liveness === 'live').length;
  const staticCount = components.reports.filter((report) => report.liveness === 'static').length;
  checks.push({
    id: 'components',
    status: componentErrors > 0 ? 'fail' : componentWarnings > 0 ? 'warn' : 'pass',
    message: `${liveCount} live, ${staticCount} static component(s) scanned, ${componentErrors} error(s), ${componentWarnings} warning(s)`,
    details: {
      files: new Set(components.reports.map((report) => report.relativeFile)).size,
      live: liveCount,
      static: staticCount,
      errors: componentErrors,
      warnings: componentWarnings,
      sidecars: sidecarFiles.length,
    },
  });

  const unique = dedupeCliDiagnostics(allDiagnostics);
  const partitioned = partitionDiagnostics(unique);
  const errors = partitioned.diagnostics;
  const warnings = partitioned.warnings;
  const notices = partitioned.notices;
  const ok = errors.length === 0 && (!strict || warnings.length === 0);
  return {
    schemaVersion: DOCTOR_SCHEMA_VERSION,
    ok,
    strict,
    project: {
      root: context.root,
      configFile: context.configFileRelative,
      routesDir: context.routesDir,
      componentsDir: context.componentsDir,
    },
    checks,
    diagnostics: [...errors, ...warnings],
    warnings,
    notices,
    summary: {
      passed: checks.filter((check) => check.status === 'pass').length,
      warnings: warnings.length,
      errors: errors.length,
    },
  };
}

// ─── Human output and CLI ───────────────────────────────────────────

function renderDoctorHuman(report: DoctorReport): string {
  const lines: string[] = [];
  lines.push(`OpenElement doctor — ${report.project.root}`);
  lines.push('');
  const icon = (status: DoctorCheck['status']): string =>
    status === 'pass' ? '✓' : status === 'fail' ? '✗' : status === 'skip' ? '-' : '!';
  for (const check of report.checks) {
    lines.push(`  ${icon(check.status)} ${check.id.padEnd(12)} ${check.message}`);
  }
  if (report.diagnostics.length > 0 || report.warnings.length > 0) {
    lines.push('');
    for (const diagnostic of [...report.diagnostics]) {
      lines.push(formatDiagnosticLine(diagnostic));
    }
  }
  lines.push('');
  lines.push(
    `Doctor: ${report.summary.passed} passed, ${report.summary.warnings} warning(s), ` +
      `${report.summary.errors} error(s)${report.strict ? ' (strict)' : ''} — ${report.ok ? 'healthy' : 'unhealthy'}`,
  );
  if (!report.ok) lines.push('Fix the diagnostics above and re-run `oe doctor`.');
  return lines.join('\n');
}

const DOCTOR_USAGE = [
  'Usage: openelement doctor [--json] [--strict]',
  '',
  'Run read-only health and configuration checks on the OpenElement project.',
  '',
  'Options:',
  '  --json                 print the stable openelement.doctor/1 JSON report',
  '  --strict               fail on warnings as well as errors',
  '  --help, -h             print this usage',
].join('\n');

function parseDoctorArgs(argv: readonly string[]): {
  readonly json: boolean;
  readonly strict: boolean;
  readonly help: boolean;
} {
  const parsed = parseArgs({
    args: [...argv],
    strict: true,
    allowPositionals: false,
    options: {
      json: { type: 'boolean' },
      strict: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  return {
    json: parsed.values.json === true,
    strict: parsed.values.strict === true,
    help: parsed.values.help === true,
  };
}

/** CLI entry for `oe doctor`. */
export async function runDoctorCli(argv: readonly string[]): Promise<void> {
  let parsed: ReturnType<typeof parseDoctorArgs>;
  try {
    parsed = parseDoctorArgs(argv);
  } catch (error) {
    console.error(
      `[openelement] ${error instanceof Error ? error.message : String(error)}\n\n${DOCTOR_USAGE}`,
    );
    process.exitCode = 2;
    return;
  }
  if (parsed.help) {
    console.log(DOCTOR_USAGE);
    process.exitCode = 0;
    return;
  }
  const report = await diagnoseProject({
    root: process.cwd(),
    strict: parsed.strict,
  });
  if (parsed.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(renderDoctorHuman(report));
  }
  process.exitCode = report.ok ? 0 : 1;
}
