import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { formatError, type CompilerDiagnostic } from '@openelement/protocol/errors';
import type { DiscoveredProject } from '../route-discovery.ts';
import { startStaticServer } from './static-serve.ts';

/** I/O overrides used by tests and embedders. */
export interface CliIo {
  readonly cwd?: string;
  readonly stdout?: (text: string) => void;
  readonly stderr?: (text: string) => void;
}

interface ParsedArgs {
  command: string | null;
  flags: Map<string, string | boolean>;
  positionals: string[];
}

const VALUE_FLAGS: ReadonlySet<string> = new Set(['port', 'host', 'out']);

function parseArgs(argv: readonly string[]): ParsedArgs {
  const flags = new Map<string, string | boolean>();
  const positionals: string[] = [];
  let command: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg.startsWith('--')) {
      const body = arg.slice(2);
      const eq = body.indexOf('=');
      if (eq !== -1) {
        flags.set(body.slice(0, eq), body.slice(eq + 1));
        continue;
      }
      if (VALUE_FLAGS.has(body)) {
        const value = argv[i + 1];
        if (value === undefined || value.startsWith('--')) {
          throw new Error(`Missing value for --${body}`);
        }
        flags.set(body, value);
        i += 1;
        continue;
      }
      flags.set(body, true);
      continue;
    }
    if (arg === '-h' || arg === '-v') {
      flags.set(arg === '-h' ? 'help' : 'version', true);
      continue;
    }
    if (command === null) command = arg;
    else positionals.push(arg);
  }
  return { command, flags, positionals };
}

function relativePath(root: string, file: string | null | undefined): string | null {
  if (!file) return null;
  const relative = path.relative(root, file).replaceAll('\\', '/');
  return relative.startsWith('..') ? file.replaceAll('\\', '/') : relative;
}

function numberFlag(parsed: ParsedArgs, name: string): number | undefined {
  const raw = parsed.flags.get(name);
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string') throw new Error(`--${name} requires a numeric value`);
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0 || value > 65535) {
    throw new Error(`Invalid --${name} value: ${raw}`);
  }
  return value;
}

function stringFlag(parsed: ParsedArgs, name: string): string | undefined {
  const raw = parsed.flags.get(name);
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string' || raw.length === 0) throw new Error(`Invalid --${name} value`);
  return raw;
}

async function existsFile(file: string): Promise<boolean> {
  try {
    const info = await stat(file);
    return info.isFile();
  } catch {
    return false;
  }
}

function compareNodeVersion(version: string): boolean {
  const [major = 0, minor = 0] = version.split('.').map((part) => Number.parseInt(part, 10) || 0);
  return major > 22 || (major === 22 && minor >= 12);
}

function explainPayload(project: DiscoveredProject): Record<string, unknown> {
  return {
    root: project.root,
    routesDir: project.routesDirRelative,
    islandsDir: project.islandsDirRelative,
    routes: project.routes.map((route) => ({
      kind: 'page',
      path: route.path,
      file: route.relativeFile,
      isNotFound: route.isNotFound,
      render: route.render,
      stream: route.stream,
    })),
    apiRoutes: project.apiRoutes.map((route) => ({
      kind: 'api',
      path: route.path,
      file: route.relativeFile,
      methods: [...route.methods],
    })),
    layout: relativePath(project.root, project.layout?.file),
    head: relativePath(project.root, project.head?.file),
    middleware: relativePath(project.root, project.middleware?.file),
    components: project.components.map((component) => ({
      tag: component.tag,
      name: component.name,
      file: component.relativeFile,
      liveness: component.liveness,
      rootMode: component.rootMode,
      reason: component.reason,
      cssImports: [...component.cssImports],
    })),
    virtualRoutes: project.virtualRoutes.map((route) => ({
      path: route.path,
      moduleId: route.moduleId ? relativePath(project.root, route.moduleId) : null,
      html: route.html !== undefined,
      render: route.render ?? 'static',
    })),
    diagnostics: project.diagnostics,
  };
}

function filterExplain(payload: Record<string, unknown>, filter: string): Record<string, unknown> {
  const match = (value: unknown): boolean =>
    typeof value === 'string' && (value.includes(filter) || value.startsWith(filter));
  const routes = (payload.routes as Array<Record<string, unknown>>).filter(
    (route) => match(route.path) || match(route.file),
  );
  const apiRoutes = (payload.apiRoutes as Array<Record<string, unknown>>).filter(
    (route) => match(route.path) || match(route.file),
  );
  const components = (payload.components as Array<Record<string, unknown>>).filter(
    (component) => match(component.tag) || match(component.name) || match(component.file),
  );
  return { ...payload, routes, apiRoutes, components };
}

function printExplainHuman(payload: Record<string, unknown>, stdout: (text: string) => void): void {
  const routes = payload.routes as Array<Record<string, unknown>>;
  const apiRoutes = payload.apiRoutes as Array<Record<string, unknown>>;
  const components = payload.components as Array<Record<string, unknown>>;
  stdout(`openElement project: ${String(payload.root)}\n`);
  stdout(`routes (${routes.length}):\n`);
  for (const route of routes) {
    stdout(`  ${String(route.path)} -> ${String(route.file)} [${String(route.render)}]\n`);
  }
  stdout(`apiRoutes (${apiRoutes.length}):\n`);
  for (const route of apiRoutes) {
    stdout(
      `  ${String(route.path)} (${(route.methods as string[]).join(', ')}) -> ${String(route.file)}\n`,
    );
  }
  stdout(`layout: ${String(payload.layout ?? 'none')}\n`);
  stdout(`head: ${String(payload.head ?? 'none')}\n`);
  stdout(`middleware: ${String(payload.middleware ?? 'none')}\n`);
  stdout(`components (${components.length}):\n`);
  for (const component of components) {
    stdout(
      `  <${String(component.tag)}> ${String(component.liveness)} (${String(component.rootMode)}) ${String(component.file)} — ${String(component.reason)}\n`,
    );
  }
}

interface DoctorIssue {
  readonly code: string;
  readonly severity: 'error' | 'warning';
  readonly message: string;
  readonly file?: string;
  readonly line?: number;
  readonly column?: number;
  readonly reason?: string;
  readonly fix?: string;
}

function diagToIssue(diagnostic: CompilerDiagnostic): DoctorIssue {
  return {
    code: diagnostic.code,
    severity: diagnostic.severity,
    message: diagnostic.message,
    ...(diagnostic.loc?.file ? { file: diagnostic.loc.file } : {}),
    ...(diagnostic.loc ? { line: diagnostic.loc.line, column: diagnostic.loc.column } : {}),
    ...(diagnostic.reason ? { reason: diagnostic.reason } : {}),
    ...(diagnostic.fix ? { fix: diagnostic.fix } : {}),
  };
}

async function runExplain(
  parsed: ParsedArgs,
  io: Required<Pick<CliIo, 'cwd' | 'stdout'>>,
): Promise<number> {
  let root = io.cwd;
  let filter: string | null = null;
  const positional = parsed.positionals[0];
  if (positional) {
    const candidate = path.resolve(root, positional);
    try {
      const info = await stat(candidate);
      if (info.isDirectory()) root = candidate;
      else filter = positional;
    } catch {
      filter = positional;
    }
  }
  const { discoverProject } = await import('../route-discovery.ts');
  const project = await discoverProject({ root, mode: 'analyze' });
  let payload = explainPayload(project);
  if (filter) payload = filterExplain(payload, filter);
  if (parsed.flags.get('json') === true) {
    io.stdout(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    printExplainHuman(payload, io.stdout);
  }
  return 0;
}

async function runDoctor(
  parsed: ParsedArgs,
  io: Required<Pick<CliIo, 'cwd' | 'stdout'>>,
): Promise<number> {
  const root = path.resolve(io.cwd);
  const nodeVersion = process.versions.node;
  const nodeOk = compareNodeVersion(nodeVersion);
  const issues: DoctorIssue[] = [];
  if (!nodeOk) {
    issues.push({
      code: 'OE_DOCTOR_NODE_VERSION',
      severity: 'error',
      message: `Node ${nodeVersion} is older than the required >=22.12.0.`,
      fix: 'Upgrade Node.js to 22.12.0 or newer.',
    });
  }
  const configCandidates = [
    'vite.config.ts',
    'vite.config.js',
    'vite.config.mjs',
    'vite.config.mts',
    'vite.config.cjs',
  ];
  let configPath: string | null = null;
  for (const candidate of configCandidates) {
    const full = path.join(root, candidate);
    if (await existsFile(full)) {
      configPath = candidate;
      break;
    }
  }
  if (!configPath) {
    issues.push({
      code: 'OE_DOCTOR_CONFIG_MISSING',
      severity: 'warning',
      message: 'No vite.config.ts found in the project root.',
      fix: 'Add a vite.config.ts using openElement().',
    });
  }
  const { discoverProject } = await import('../route-discovery.ts');
  const project = await discoverProject({ root, mode: 'analyze' });
  for (const diagnostic of project.diagnostics) issues.push(diagToIssue(diagnostic));
  const errors = issues.filter((issue) => issue.severity === 'error');
  const ok = errors.length === 0;
  const payload = {
    ok,
    node: { version: nodeVersion, required: '>=22.12.0', ok: nodeOk },
    config: { path: configPath, ok: configPath !== null },
    root,
    issues,
    errors: errors.length,
  };
  if (parsed.flags.get('json') === true) {
    io.stdout(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    io.stdout(ok ? 'doctor: ok\n' : `doctor: ${errors.length} error(s)\n`);
    for (const issue of issues) {
      const location = issue.file
        ? ` (${issue.file}${issue.line ? `:${issue.line}:${issue.column ?? 1}` : ''})`
        : '';
      io.stdout(`  [${issue.code}] ${issue.severity}: ${issue.message}${location}\n`);
    }
  }
  return ok ? 0 : 1;
}

async function runCem(
  parsed: ParsedArgs,
  io: Required<Pick<CliIo, 'cwd' | 'stdout'>>,
): Promise<number> {
  const root = path.resolve(io.cwd);
  const outFlag = stringFlag(parsed, 'out');
  const outFile = path.resolve(root, outFlag ?? 'custom-elements.json');
  const [{ discoverProject }, { extractCem }] = await Promise.all([
    import('../route-discovery.ts'),
    import('@openelement/compiler'),
  ]);
  const project = await discoverProject({ root, mode: 'analyze' });
  const live = project.components.filter((component) => component.liveness === 'live');
  const manifest = extractCem(
    live.map((component) => ({ filePath: component.file, source: component.source })),
  );
  await mkdir(path.dirname(outFile), { recursive: true });
  await writeFile(outFile, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  io.stdout(`${relativePath(root, outFile) ?? outFile}\n`);
  return 0;
}

const USAGE = `Usage: oe <command> [options]

Commands:
  dev [--port N] [--host H]     Start the Vite dev server
  build                         Build client, server, and static pages
  start [--port N] [--host H]   Serve dist-public + dist/server/entry.js
  explain [--json] [path]       Explain discovered routes and components
  doctor [--json]               Check project health and diagnostics
  cem [--out path]              Emit the WCCG custom elements manifest
`;

/**
 * Run one CLI command and return its process exit code. Long-running commands
 * (`dev`, `start`) resolve after listening while the open handle keeps Node alive.
 */
export async function runCli(argv: readonly string[], io: CliIo = {}): Promise<number> {
  const cwd = path.resolve(io.cwd ?? process.cwd());
  const stdout = io.stdout ?? ((text: string): void => void process.stdout.write(text));
  const stderr = io.stderr ?? ((text: string): void => void process.stderr.write(text));
  let parsed: ParsedArgs;
  try {
    parsed = parseArgs(argv);
  } catch (error) {
    stderr(`${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  if (parsed.flags.get('version') === true || parsed.command === 'version') {
    const pkg = JSON.parse(
      await readFile(new URL('../../package.json', import.meta.url), 'utf8'),
    ) as { version?: string };
    stdout(`${pkg.version ?? '0.0.0'}\n`);
    return 0;
  }
  if (parsed.flags.get('help') === true || !parsed.command || parsed.command === 'help') {
    stdout(USAGE);
    return 0;
  }
  try {
    switch (parsed.command) {
      case 'dev': {
        const port = numberFlag(parsed, 'port');
        const host = stringFlag(parsed, 'host');
        const { createServer } = await import('vite');
        const server = await createServer({
          root: cwd,
          ...(port !== undefined || host !== undefined
            ? { server: { ...(port !== undefined ? { port } : {}), ...(host ? { host } : {}) } }
            : {}),
        });
        await server.listen();
        server.printUrls();
        return 0;
      }
      case 'build': {
        const { createBuilder } = await import('vite');
        const builder = await createBuilder({ root: cwd });
        await builder.buildApp();
        stdout('build complete\n');
        return 0;
      }
      case 'start': {
        const envPort = (name: string): number | undefined => {
          const raw = process.env[name];
          if (!raw) return undefined;
          const n = Number(raw);
          return Number.isInteger(n) && n >= 0 ? n : undefined;
        };
        const port =
          numberFlag(parsed, 'port') ?? envPort('OPEN_ELEMENT_PORT') ?? envPort('PORT') ?? 3000;
        const host =
          stringFlag(parsed, 'host') ??
          process.env.OPEN_ELEMENT_HOST ??
          process.env.HOST ??
          '127.0.0.1';
        const distDir = path.join(cwd, 'dist');
        const distPublic = path.join(cwd, 'dist-public');
        const hasBuild = await Promise.all([
          stat(distDir).then(
            (info) => info.isDirectory(),
            () => false,
          ),
          stat(distPublic).then(
            (info) => info.isDirectory(),
            () => false,
          ),
        ]);
        if (!hasBuild[0] || !hasBuild[1]) {
          stderr('openElement start: no build output found. Run `oe build` first.\n');
          return 1;
        }
        const running = await startStaticServer({ root: cwd, port, host });
        stdout(`openElement server listening on ${running.url}\n`);
        return 0;
      }
      case 'explain':
        return await runExplain(parsed, { cwd, stdout });
      case 'doctor':
        return await runDoctor(parsed, { cwd, stdout });
      case 'cem':
        return await runCem(parsed, { cwd, stdout });
      default:
        stderr(`Unknown command: ${parsed.command}\n${USAGE}`);
        return 2;
    }
  } catch (error) {
    stderr(`${formatError(error)}\n`);
    return 1;
  }
}
