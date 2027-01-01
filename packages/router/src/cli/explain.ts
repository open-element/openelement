/**
 * `oe explain <file-or-route> [--json]` — agent-first component and route
 * explanation (ADR-0207 §9).
 *
 * Reads the canonical compiler liveness classifier, generated-element lane,
 * route/island scanners and build ledger. Never prompts; under `--json` it
 * emits one stable `openelement.explain/1` document on stdout.
 */

import process from 'node:process';
import { existsSync, statSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  EXPLAIN_SCHEMA_VERSION,
  cliDiagnostic,
  dedupeCliDiagnostics,
  formatDiagnosticLine,
  hasErrorDiagnostic,
  partitionDiagnostics,
  type CliDiagnostic,
} from './diagnostics.ts';
import {
  analyzeComponentModule,
  analyzeProjectComponents,
  buildRouteReport,
  createImportLivenessResolver,
  findRouteEntry,
  isInsideDirectory,
  loadBuildLedgerContext,
  loadProjectContext,
  relativePosix,
  scanProjectRoutes,
  type BuildLedgerContext,
  type ComponentReport,
  type ProjectContext,
  type RouteReport,
} from './project-analysis.ts';

export interface ExplainTargetInfo {
  readonly kind: 'project' | 'component' | 'route' | 'not-found';
  readonly path?: string;
  readonly file?: string;
  readonly route?: string;
}

export interface ExplainReport {
  readonly schemaVersion: typeof EXPLAIN_SCHEMA_VERSION;
  readonly ok: boolean;
  readonly target: ExplainTargetInfo;
  readonly project: {
    readonly root: string;
    readonly configFile: string | null;
    readonly routesDir: string;
    readonly componentsDir: string;
    readonly islandsDir: string;
  };
  readonly ledger: {
    readonly found: boolean;
    readonly path: string | null;
    readonly assets: number;
    readonly components: number;
  };
  readonly components: readonly ComponentReport[];
  readonly routes: readonly RouteReport[];
  readonly items: readonly (ComponentReport | RouteReport)[];
  readonly entries: readonly (ComponentReport | RouteReport)[];
  readonly diagnostics: readonly CliDiagnostic[];
  readonly warnings: readonly CliDiagnostic[];
  readonly notices: readonly CliDiagnostic[];
  readonly hints: readonly string[];
}

export interface BuildExplainOptions {
  readonly root?: string;
  readonly target?: string;
}

function buildProjectSection(context: ProjectContext): ExplainReport['project'] {
  return {
    root: context.root,
    configFile: context.configFileRelative,
    routesDir: context.routesDir,
    componentsDir: context.componentsDir,
    islandsDir: context.islandsDir,
  };
}

function buildLedgerSection(ledger: BuildLedgerContext): ExplainReport['ledger'] {
  return {
    found: ledger.found,
    path: ledger.path,
    assets: ledger.assets.size,
    components: ledger.components.length,
  };
}

function targetInfoForComponent(context: ProjectContext, file: string): ExplainTargetInfo {
  return {
    kind: 'component',
    path: relativePosix(context.root, file),
    file,
  };
}

function targetInfoForRoute(
  context: ProjectContext,
  file: string,
  routePath?: string,
): ExplainTargetInfo {
  return {
    kind: 'route',
    path: relativePosix(context.root, file),
    file,
    ...(routePath === undefined ? {} : { route: routePath }),
  };
}

function routeNotesForFile(
  notes: readonly CliDiagnostic[],
  context: ProjectContext,
  file: string,
): CliDiagnostic[] {
  const wanted = resolve(file);
  return notes.filter((note) => note.loc.file !== null && resolve(note.loc.file) === wanted);
}

function collectReportItemDiagnostics(
  items: readonly (ComponentReport | RouteReport)[],
): CliDiagnostic[] {
  const all: CliDiagnostic[] = [];
  for (const item of items) {
    all.push(...item.diagnostics, ...item.warnings);
  }
  return dedupeCliDiagnostics(all);
}

function buildExplainReportWithContext(
  context: ProjectContext,
  ledger: BuildLedgerContext,
  target: ExplainTargetInfo,
  components: ComponentReport[],
  routes: RouteReport[],
  projectDiagnostics: CliDiagnostic[],
  hints: Set<string>,
): ExplainReport {
  const combined = [...components, ...routes];
  const all = dedupeCliDiagnostics([
    ...projectDiagnostics,
    ...collectReportItemDiagnostics(combined),
  ]);
  const partitioned = partitionDiagnostics(all);
  for (const item of combined) {
    if (item.bytesHint !== null) hints.add(item.bytesHint);
  }
  if (!ledger.found) {
    hints.add(
      'No build ledger found. Run `oe build` (with openElement({ ledger: true })) to measure component closure bytes.',
    );
  }
  const errorDiagnostics = partitioned.diagnostics;
  return {
    schemaVersion: EXPLAIN_SCHEMA_VERSION,
    ok: !hasErrorDiagnostic(errorDiagnostics),
    target,
    project: buildProjectSection(context),
    ledger: buildLedgerSection(ledger),
    components,
    routes,
    items: combined,
    entries: combined,
    diagnostics: [...errorDiagnostics, ...partitioned.warnings],
    warnings: partitioned.warnings,
    notices: partitioned.notices,
    hints: [...hints],
  };
}

function targetNotFoundReport(
  context: ProjectContext,
  ledger: BuildLedgerContext,
  target: string,
): ExplainReport {
  const file = isAbsolute(target) ? target : resolve(context.root, target);
  const diagnostic = cliDiagnostic({
    code: 'OE_EXPLAIN_TARGET_NOT_FOUND',
    severity: 'error',
    file: null,
    line: null,
    column: null,
    reason: `No component file, route file, or route path matched "${target}".`,
    fix: 'Pass an existing component file, route file, route path, or omit the target to inspect the whole project.',
  });
  const hints = new Set<string>();
  if (!ledger.found) {
    hints.add(
      'No build ledger found. Run `oe build` (with openElement({ ledger: true })) to measure component closure bytes.',
    );
  }
  return buildExplainReportWithContext(
    context,
    ledger,
    { kind: 'not-found', path: relativePosix(context.root, file), file },
    [],
    [],
    [diagnostic],
    hints,
  );
}

/** Build the `openelement.explain/1` report for a target file, route, or project. */
export async function buildExplainReport(
  options: BuildExplainOptions = {},
): Promise<ExplainReport> {
  const context = loadProjectContext(options.root ?? process.cwd());
  const ledger = loadBuildLedgerContext(context.root);
  const resolver = createImportLivenessResolver();
  const projectDiagnostics: CliDiagnostic[] = [];
  const hints = new Set<string>();
  if (ledger.warning !== null) projectDiagnostics.push(ledger.warning);

  if (options.target === undefined) {
    const componentResult = await analyzeProjectComponents(context, { resolver, ledger });
    if (!existsSync(context.componentsDirAbs)) {
      projectDiagnostics.push(
        cliDiagnostic({
          code: 'OE_DOCTOR_COMPONENTS_DIR_MISSING',
          severity: 'warning',
          file: relativePosix(context.root, context.componentsDirAbs),
          reason: `The components directory "${context.componentsDir}" does not exist.`,
          fix: 'Create app/components/ for components or configure componentsDir/islandsDir in vite.config.ts.',
        }),
      );
    }
    const routeOutcome = await scanProjectRoutes(context);
    const routeReports: RouteReport[] = [];
    for (const entry of routeOutcome.routes) {
      const file = resolve(context.routesDirAbs, entry.filePath);
      routeReports.push(
        buildRouteReport(
          entry,
          context,
          { resolver, ledger },
          routeNotesForFile(routeOutcome.diagnostics, context, file),
        ),
      );
    }
    projectDiagnostics.push(...routeOutcome.diagnostics);
    return buildExplainReportWithContext(
      context,
      ledger,
      { kind: 'project', path: '.' },
      [...componentResult.reports],
      routeReports,
      dedupeCliDiagnostics([
        ...componentResult.diagnostics,
        ...componentResult.warnings,
        ...projectDiagnostics,
      ]),
      hints,
    );
  }

  const target = options.target;
  const candidate = isAbsolute(target) ? target : resolve(context.root, target);
  let candidateExists = false;
  let candidateIsDirectory = false;
  if (existsSync(candidate)) {
    try {
      candidateExists = true;
      candidateIsDirectory = statSync(candidate).isDirectory();
    } catch {
      candidateExists = false;
    }
  }
  if (candidateExists && !candidateIsDirectory) {
    const file = resolve(candidate);
    if (isInsideDirectory(context.routesDirAbs, file)) {
      const routeOutcome = await scanProjectRoutes(context);
      const entry = findRouteEntry(routeOutcome.routes, context, { file });
      if (entry === undefined) {
        if (routeOutcome.diagnostics.length > 0) {
          return buildExplainReportWithContext(
            context,
            ledger,
            targetInfoForRoute(context, file),
            [],
            [],
            dedupeCliDiagnostics([...routeOutcome.diagnostics, ...projectDiagnostics]),
            hints,
          );
        }
        return targetNotFoundReport(context, ledger, target);
      }
      const routeReport = buildRouteReport(
        entry,
        context,
        { resolver, ledger },
        routeNotesForFile(routeOutcome.diagnostics, context, file),
      );
      return buildExplainReportWithContext(
        context,
        ledger,
        targetInfoForRoute(context, file, entry.path),
        [],
        [routeReport],
        dedupeCliDiagnostics([...routeOutcome.diagnostics, ...projectDiagnostics]),
        hints,
      );
    }
    const analyzed = analyzeComponentModule(file, context, { resolver, ledger });
    if (analyzed === null) return targetNotFoundReport(context, ledger, target);
    return buildExplainReportWithContext(
      context,
      ledger,
      targetInfoForComponent(context, file),
      [...analyzed.reports],
      [],
      dedupeCliDiagnostics([
        ...analyzed.moduleDiagnostics,
        ...analyzed.moduleWarnings,
        ...projectDiagnostics,
      ]),
      hints,
    );
  }

  // A route URL spelling (`/about` or `about`): resolve through the canonical
  // route scanner before failing closed.
  if (target.startsWith('/')) {
    const routeOutcome = await scanProjectRoutes(context);
    const entry = routeOutcome.routes.find((route) => route.path === target);
    if (entry !== undefined) {
      const file = resolve(context.routesDirAbs, entry.filePath);
      const routeReport = buildRouteReport(
        entry,
        context,
        { resolver, ledger },
        routeNotesForFile(routeOutcome.diagnostics, context, file),
      );
      return buildExplainReportWithContext(
        context,
        ledger,
        targetInfoForRoute(context, file, entry.path),
        [],
        [routeReport],
        dedupeCliDiagnostics([...routeOutcome.diagnostics, ...projectDiagnostics]),
        hints,
      );
    }
    if (candidateExists && candidateIsDirectory) {
      return await buildExplainReport({ root: options.root ?? process.cwd() });
    }
    return targetNotFoundReport(context, ledger, target);
  }
  if (candidateExists && candidateIsDirectory) {
    // A directory target is the project root/workspace inspection.
    return await buildExplainReport({ root: options.root ?? process.cwd() });
  }
  const routePath = target.startsWith('/') ? target : `/${target}`;
  const routeOutcome = await scanProjectRoutes(context);
  const entry = routeOutcome.routes.find((route) => route.path === routePath);
  if (entry !== undefined) {
    const file = resolve(context.routesDirAbs, entry.filePath);
    const routeReport = buildRouteReport(
      entry,
      context,
      { resolver, ledger },
      routeNotesForFile(routeOutcome.diagnostics, context, file),
    );
    return buildExplainReportWithContext(
      context,
      ledger,
      targetInfoForRoute(context, file, entry.path),
      [],
      [routeReport],
      dedupeCliDiagnostics([...routeOutcome.diagnostics, ...projectDiagnostics]),
      hints,
    );
  }
  return targetNotFoundReport(context, ledger, target);
}

// ─── Human output ───────────────────────────────────────────────────

function formatBytes(item: ComponentReport | RouteReport): string {
  if (item.bytes === null) return '-';
  return `${item.bytes.raw} B (${item.bytes.gzip} B gzip)`;
}

function formatItemLocation(item: ComponentReport | RouteReport): string {
  return item.kind === 'route' ? `${item.path} (${item.relativeFile})` : item.relativeFile;
}

function formatItemDriver(item: ComponentReport | RouteReport): string {
  if (item.driver.tier === 'direct') return `direct (${item.driver.factory ?? 'direct'})`;
  if (item.driver.tier === 'none') return 'none';
  return 'generic';
}

function renderExplainHuman(report: ExplainReport): string {
  const lines: string[] = [];
  const targetLabel =
    report.target.kind === 'project'
      ? 'whole project'
      : report.target.kind === 'route'
        ? `${report.target.route ?? report.target.path ?? ''}`
        : (report.target.path ?? '');
  lines.push(`OpenElement explain — ${targetLabel}`);
  lines.push('');

  if (report.items.length === 0) {
    lines.push('No components or routes matched this target.');
  } else {
    const rows = report.items.map((item) => [
      item.kind,
      formatItemLocation(item),
      item.liveness,
      item.tag,
      item.rootMode,
      item.defaultHydrate,
      formatItemDriver(item),
      formatBytes(item),
    ]);
    const headers = ['KIND', 'TARGET', 'LIVENESS', 'TAG', 'ROOT', 'HYDRATE', 'DRIVER', 'BYTES'];
    const widths = headers.map((header, index) =>
      Math.max(header.length, ...rows.map((row) => row[index]!.length)),
    );
    const renderRow = (row: readonly string[]): string =>
      row
        .map((cell, index) => cell.padEnd(widths[index]!))
        .join('  ')
        .trimEnd();
    lines.push(renderRow(headers));
    lines.push(renderRow(widths.map((width) => '-'.repeat(width))));
    for (const row of rows) lines.push(renderRow(row));
    lines.push('');
  }

  for (const item of report.items) {
    lines.push(
      `${item.kind === 'route' ? `Route ${item.path}` : `Component ${item.name}`} — ${item.relativeFile}`,
    );
    lines.push(`  liveness:  ${item.liveness}`);
    lines.push(`  reason:    ${item.reason}`);
    lines.push(
      `  trigger:   ${item.triggerLoc.file}:${item.triggerLoc.line}:${item.triggerLoc.column}`,
    );
    lines.push(`  tag:       ${item.tag}`);
    lines.push(`  root:      ${item.rootMode}`);
    lines.push(`  hydrate:   ${item.defaultHydrate}`);
    lines.push(`  form:      ${item.formAssociated ? 'associated' : 'not associated'}`);
    lines.push(`  styles:    ${item.styles.length === 0 ? '(none)' : item.styles.join(', ')}`);
    lines.push(
      `  driver:    ${formatItemDriver(item)}${item.driver.reason === null ? '' : ` — ${item.driver.reason}`}`,
    );
    lines.push(
      `  bytes:     ${
        item.bytes === null
          ? `not measured${item.bytesHint === null ? '' : ` — ${item.bytesHint}`}`
          : `${item.bytes.raw} B raw, ${item.bytes.gzip} B gzip`
      }`,
    );
    for (const diagnostic of [...item.diagnostics, ...item.warnings]) {
      lines.push(`  ${formatDiagnosticLine(diagnostic)}`);
    }
    lines.push('');
  }

  for (const diagnostic of [...report.diagnostics, ...report.notices]) {
    lines.push(formatDiagnosticLine(diagnostic));
  }
  for (const hint of report.hints) lines.push(`Hint: ${hint}`);
  if (report.diagnostics.length > 0 || report.warnings.length > 0) lines.push('');
  const live = report.components.filter((component) => component.liveness === 'live').length;
  const staticCount = report.components.filter(
    (component) => component.liveness === 'static',
  ).length;
  const errorCount = report.diagnostics.filter(
    (diagnostic) => diagnostic.severity === 'error',
  ).length;
  lines.push(
    `Summary: ${report.components.length} component(s) (${live} live, ${staticCount} static), ` +
      `${report.routes.length} route(s), ${errorCount} error(s), ` +
      `${report.warnings.length} warning(s)`,
  );
  return lines.join('\n');
}

const EXPLAIN_USAGE = [
  'Usage: openelement explain [file-or-route] [--json]',
  '',
  'Inspect a component file, a route file, a route path, or the whole project',
  'using the canonical compiler liveness classifier, route scanner and build',
  'ledger.',
  '',
  'Options:',
  '  --json                 print the stable openelement.explain/1 JSON report',
  '  --help, -h             print this usage',
].join('\n');

function parseExplainArgs(argv: readonly string[]): {
  readonly json: boolean;
  readonly help: boolean;
  readonly target?: string;
} {
  const parsed = parseArgs({
    args: [...argv],
    strict: true,
    allowPositionals: true,
    options: {
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (parsed.positionals.length > 1) {
    throw new Error('oe explain accepts at most one file-or-route target');
  }
  return {
    json: parsed.values.json === true,
    help: parsed.values.help === true,
    ...(parsed.positionals[0] === undefined ? {} : { target: parsed.positionals[0] }),
  };
}

/** CLI entry for `oe explain`. */
export async function runExplainCli(argv: readonly string[]): Promise<void> {
  let parsed: ReturnType<typeof parseExplainArgs>;
  try {
    parsed = parseExplainArgs(argv);
  } catch (error) {
    console.error(
      `[openelement] ${error instanceof Error ? error.message : String(error)}\n\n${EXPLAIN_USAGE}`,
    );
    process.exitCode = 2;
    return;
  }
  if (parsed.help) {
    console.log(EXPLAIN_USAGE);
    process.exitCode = 0;
    return;
  }
  const report = await buildExplainReport({
    target: parsed.target,
    root: process.cwd(),
  });
  if (parsed.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(renderExplainHuman(report));
  }
  process.exitCode = report.ok ? 0 : 1;
}
