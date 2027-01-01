/**
 * Agent-first CLI diagnostics: the diagnostic entry shape shared by
 * `oe explain`, `oe doctor` and `oe cem` (ADR-0207 §9). This is the per-entry
 * envelope embedded in `openelement.explain/1` and `openelement.doctor/1`
 * reports — it is not a standalone schema tag (the protocol package owns its
 * own diagnostics contract).
 *
 * One entry shape for every machine-readable issue:
 *
 *   { code, severity, loc: { file, line, column }, reason, fix }
 *
 * The producers keep their own stable codes (the compiler's `OEC####`
 * diagnostics, the router's `OE_*` codes); this module projects both the
 * compiler's structured record and router scan notes onto that ONE envelope so
 * an agent can locate and repair a failure without scraping prose.
 */

/** Severity vocabulary of the CLI envelope. */
export type CliDiagnosticSeverity = 'error' | 'warning' | 'info';

/** Source location of a CLI diagnostic. Values are null for host-level issues. */
export interface CliDiagnosticLocation {
  readonly file: string | null;
  readonly line: number | null;
  readonly column: number | null;
}

/** One diagnostic in the shared CLI diagnostic envelope. */
export interface CliDiagnostic {
  readonly code: string;
  readonly severity: CliDiagnosticSeverity;
  readonly loc: CliDiagnosticLocation;
  readonly reason: string;
  readonly fix: string;
}

/** Stable schema tag for `oe explain --json`. */
export const EXPLAIN_SCHEMA_VERSION = 'openelement.explain/1' as const;

/** Stable schema tag for `oe doctor --json`. */
export const DOCTOR_SCHEMA_VERSION = 'openelement.doctor/1' as const;

/**
 * Structural shape of a compiler diagnostic (or a router scan record): the
 * fields the projection reads. Kept structural so the CLI can accept both the
 * compiler's `CompilerDiagnostic` and its `ElementCompilerDiagnostic` aliases
 * without importing compiler internals.
 */
export interface CompilerDiagnosticInput {
  readonly code: string;
  readonly severity?: 'error' | 'warning' | 'info';
  readonly message: string;
  readonly file?: string;
  readonly line?: number;
  readonly character?: number;
  readonly reason?: string;
  readonly fix?: string;
  readonly loc?: {
    readonly file: string;
    readonly line: number;
    readonly column: number;
  };
}

/** Manual diagnostic input; every field except `code`/`reason` is defaulted. */
export interface CliDiagnosticInput {
  readonly code: string;
  readonly reason: string;
  readonly fix: string;
  readonly severity?: CliDiagnosticSeverity;
  readonly file?: string | null;
  readonly line?: number | null;
  readonly column?: number | null;
  readonly loc?: CliDiagnosticLocation;
}

const FIX_BY_CODE: Readonly<Record<string, string>> = {
  OEC9043:
    'Move the browser/DOM global access into effect(), onConnect(), onDispose(), ref(), or a JSX event handler.',
  OEC9050:
    'Write every attribute explicitly, spread the typed props parameter, or spread a component-local object literal with static keys.',
  OEC9051: 'Remove the openElement sidecar and run the Beta 4 codemod (ADR-0207 migration).',
  OEC9052:
    'Write <template shadowrootmode="open"> or <template shadowrootmode="closed"> as the component root.',
  'OE-ROUTE-001':
    'Add a default-exported page component (export default function Page() { return <...>; }) or rename the file.',
  'OE-ROUTE-003':
    'Export an HTTP method handler (GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS) or a default export from the API route module.',
  'OE-ROUTE-005': 'Make _error.tsx default-export an error-boundary function returning JSX.',
  'OE-MIGRATE-001':
    'Migrate nested _middleware/_app/_404/_500 files to the Beta 3 conventions (app/middleware.ts, app/layout.tsx, app/routes/404.tsx, _error.tsx).',
  'OE-MIGRATE-002':
    'Move components from app/islands/ to app/components/ and configure dirs.islands to app/components if set.',
  OE_SCAN_ROUTES_DIR_MISSING:
    'Create the routes directory (for example app/routes/index.tsx) or configure routesDir in vite.config.ts.',
  OE_SCAN_ROUTE_FILE_VANISHED: 'Re-run the command; the route file disappeared during scanning.',
  OE_SCAN_ROUTE_MODULE_UNREADABLE:
    'Check the route file permissions/contents and re-run the command.',
  OE_DOCTOR_NODE_VERSION:
    'Install a supported Node.js release from https://nodejs.org/en/download and re-run oe doctor.',
  OE_DOCTOR_VERSION_MISMATCH:
    'Install matching @openelement/element and @openelement/router versions (for example run npm install @openelement/element@latest @openelement/router@latest).',
  OE_DOCTOR_PACKAGE_MISSING:
    'Install the OpenElement packages (npm install @openelement/element @openelement/router).',
  OE_DOCTOR_PEER_MISSING:
    'Install the optional peer package (npm install -D <peer>) and re-run oe doctor.',
  OE_DOCTOR_LIT_MISSING:
    'Install the Lit peer packages required by the Lit adapter (npm install lit @lit-labs/ssr @lit-labs/ssr-client).',
  OE_DOCTOR_VITE_CONFIG_MISSING:
    'Create vite.config.ts exporting defineConfig({ plugins: [...openElement()] }).',
  OE_DOCTOR_CONFIG_INVALID: 'Fix the syntax error in the Vite config file and re-run oe doctor.',
  OE_DOCTOR_CONFIG_NO_OPENELEMENT:
    'Add openElement() from "@openelement/router/vite" to the Vite config plugins array.',
  OE_DOCTOR_COMPONENTS_DIR_MISSING:
    'Create app/components/ for components or configure componentsDir/islandsDir in vite.config.ts.',
  OE_EXPLAIN_LEDGER_INVALID:
    'Re-run oe build (with the ledger option enabled) to regenerate a valid dist/oe-ledger.json.',
  OE_EXPLAIN_TARGET_NOT_FOUND:
    'Pass an existing component file, route file, route path, or omit the target to inspect the whole project.',
  OE_DOCTOR_LEDGER_INVALID:
    'Re-run oe build (with the ledger option enabled) to regenerate a valid build ledger.',
};

/** Build one envelope entry with all required fields populated. */
export function cliDiagnostic(input: CliDiagnosticInput): CliDiagnostic {
  const loc: CliDiagnosticLocation = input.loc ?? {
    file: input.file ?? null,
    line: input.line ?? (input.file != null ? 1 : null),
    column: input.column ?? (input.file != null ? 1 : null),
  };
  return {
    code: input.code,
    severity: input.severity ?? 'error',
    loc,
    reason: input.reason.length > 0 ? input.reason : input.code,
    fix:
      input.fix.length > 0 ? input.fix : (FIX_BY_CODE[input.code] ?? genericFix(input.code, loc)),
  };
}

function genericFix(code: string, loc: CliDiagnosticLocation): string {
  const where = loc.file === null ? '' : ` at ${loc.file}:${loc.line ?? 1}:${loc.column ?? 1}`;
  return `Resolve ${code}${where} and re-run the command.`;
}

function parseMessage(message: string): { reason: string; fix?: string } {
  let rest = message.trim();
  // Compiler frontend refusals prefix the internal refusal code in brackets:
  // `[OEIR_BROWSER_GLOBAL_IN_SSR] browser/DOM global 'window' ...; fix: ...`.
  const bracket = /^\[[^\]]+\]\s*/.exec(rest);
  if (bracket !== null) rest = rest.slice(bracket[0].length).trim();
  const marker = '; fix: ';
  const index = rest.indexOf(marker);
  if (index !== -1) {
    const reason = rest.slice(0, index).trim();
    const fix = rest.slice(index + marker.length).trim();
    return { reason: reason.length > 0 ? reason : rest, ...(fix.length > 0 ? { fix } : {}) };
  }
  return { reason: rest };
}

/** Project one compiler/router diagnostic onto the CLI envelope. */
export function projectCompilerDiagnostic(
  diagnostic: CompilerDiagnosticInput,
  defaults: { readonly file?: string | null } = {},
): CliDiagnostic {
  const file = diagnostic.loc?.file ?? diagnostic.file ?? defaults.file ?? null;
  const line = diagnostic.loc?.line ?? diagnostic.line ?? (file !== null ? 1 : null);
  const column = diagnostic.loc?.column ?? diagnostic.character ?? (file !== null ? 1 : null);
  const parsed = parseMessage(diagnostic.message);
  const reason =
    (diagnostic.reason ?? parsed.reason).trim() || diagnostic.message.trim() || diagnostic.code;
  const fix =
    diagnostic.fix ??
    parsed.fix ??
    FIX_BY_CODE[diagnostic.code] ??
    genericFix(diagnostic.code, { file, line, column });
  return {
    code: diagnostic.code,
    severity: diagnostic.severity ?? 'error',
    loc: { file, line, column },
    reason,
    fix,
  };
}

/** Deduplicate diagnostics by their stable machine identity, preserving order. */
export function dedupeCliDiagnostics(diagnostics: readonly CliDiagnostic[]): CliDiagnostic[] {
  const seen = new Set<string>();
  const result: CliDiagnostic[] = [];
  for (const diagnostic of diagnostics) {
    const key = [
      diagnostic.code,
      diagnostic.severity,
      diagnostic.loc.file ?? '',
      diagnostic.loc.line ?? '',
      diagnostic.loc.column ?? '',
      diagnostic.reason,
      diagnostic.fix,
    ].join('\u0000');
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(diagnostic);
  }
  return result;
}

/** True when any entry is an error. */
export function hasErrorDiagnostic(diagnostics: readonly CliDiagnostic[]): boolean {
  return diagnostics.some((diagnostic) => diagnostic.severity === 'error');
}

/** Split an issue list into errors/warnings and the remaining info notices. */
export function partitionDiagnostics(diagnostics: readonly CliDiagnostic[]): {
  readonly diagnostics: CliDiagnostic[];
  readonly warnings: CliDiagnostic[];
  readonly notices: CliDiagnostic[];
} {
  const unique = dedupeCliDiagnostics(diagnostics);
  return {
    diagnostics: unique.filter((diagnostic) => diagnostic.severity === 'error'),
    warnings: unique.filter((diagnostic) => diagnostic.severity === 'warning'),
    notices: unique.filter((diagnostic) => diagnostic.severity === 'info'),
  };
}

/** One human-readable diagnostic line shared by every CLI command. */
export function formatDiagnosticLine(diagnostic: CliDiagnostic): string {
  const { file, line, column } = diagnostic.loc;
  const location =
    file === null
      ? ''
      : ` (${file}${line !== null ? `:${line}${column !== null ? `:${column}` : ''}` : ''})`;
  return `[${diagnostic.code}] ${diagnostic.severity}: ${diagnostic.reason}${location} — fix: ${diagnostic.fix}`;
}
