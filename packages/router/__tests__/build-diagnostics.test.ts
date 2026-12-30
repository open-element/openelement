/**
 * The build exit's diagnostics aggregation (#1612).
 *
 * The envelope type is protocol's; THIS is the router half of the seam: the
 * in-process collector the plugins record coded warnings into, the failure
 * walker that maps whatever the build threw (the compiler's structured
 * record, an `OpenElementError`, a plain error, a cause chain) onto
 * envelopes, and the one report assembly the CLI exit writes. The contract:
 * a failing fixture build yields ONE aggregate containing every code, and a
 * warning recorded mid-build survives into the same report.
 */
import { expect, test } from 'vitest';
import {
  CompiledElementError,
  compileGeneratedElementIfAdmitted,
  recordCompilerDiagnostics,
  takeCompilerDiagnostics,
} from '@openelement/compiler';
import {
  DIAGNOSTIC_REPORT_FORMAT,
  diagnosticReport,
  type DiagnosticEnvelope,
} from '@openelement/protocol/diagnostics';
import { CompilerErrorCode, ErrorCode, OpenElementError } from '@openelement/protocol/errors';
import {
  beginServeDiagnosticsScope,
  buildExitReport,
  buildFailureEnvelopes,
  BUILD_WARNING_RECORD_CAPACITY,
  formatDiagnosticLine,
  formatNativeRouteScanFailure,
  recordBuildDiagnostic,
  resetBuildExitRecords,
  takeBuildDiagnostics,
} from '../src/vite/internal/build-diagnostics.ts';

const FILE = '/proj/app/components/oe-probe.tsx';

function compiledFailingModule(): CompiledElementError {
  // The envelope walk only needs A real structured compiler refusal: an OEC code
  // and an authored location. Alpha16 retired the class lane that used to
  // produce it, so the fixture is built through the surviving generated lane —
  // a sidecar-admitted island with a spread whose key set cannot be proven
  // statically (a parenthesized expression), which the lane refuses with
  // OEC9042 — and the assertions below still pin the envelope seam rather than
  // any class-grammar diagnostic that no longer exists.
  const source = [
    "export const openElement = ({ hydrate: 'idle', tag: 'oe-probe' });",
    'function Probe() {',
    '  const rest = {};',
    '  return <div {...(rest)}>probe</div>;',
    '}',
    'export default Probe;',
    '',
  ].join('\n');
  try {
    compileGeneratedElementIfAdmitted(source, FILE, { site: { tag: 'oe-probe' } });
  } catch (error) {
    if (error instanceof CompiledElementError) return error;
    throw error;
  }
  throw new Error('the module compiled; a diagnostic was expected');
}

test('the collector records coded warnings and take() drains them once', () => {
  resetBuildExitRecords();
  const warning: DiagnosticEnvelope = {
    code: 'OE_PACKAGE_ADMISSION_MANIFEST_LESS',
    severity: 'warning',
    phase: 'build',
    message: 'the component package has no valid OpenElement manifest',
    file: 'node_modules/@acme/ui/dist/element.ts',
    hint: 'ship a manifest export through the ./manifest subpath',
  };
  recordBuildDiagnostic(warning);
  expect(takeBuildDiagnostics()).toEqual([warning]);
  // Drained: the next build exit starts from an empty slate.
  expect(takeBuildDiagnostics()).toEqual([]);
});

test('the human line keeps the [CODE] token contract and names the location', () => {
  const line = formatDiagnosticLine({
    code: 'OE_PACKAGE_ADMISSION_DYNAMIC_UNPROVEN',
    severity: 'warning',
    phase: 'build',
    message: '"app/entry.tsx" imports "@acme/ui" only through a dynamic import()',
    file: 'app/entry.tsx',
    hint: 'Declare "@acme/ui" in packageIslands.',
  });
  expect(line.startsWith('[OE_PACKAGE_ADMISSION_DYNAMIC_UNPROVEN] ')).toBe(true);
  expect(line).toContain('app/entry.tsx');
  expect(line).toContain('Declare "@acme/ui" in packageIslands.');
  // A record without a location degrades to the bare token + message.
  expect(
    formatDiagnosticLine({
      code: 'OE_X',
      severity: 'info',
      phase: 'build',
      message: 'no location known',
    }),
  ).toEqual('[OE_X] no location known');
});

test('a compiler failure walks out as the family code plus every OEC member', () => {
  resetBuildExitRecords();
  const failure = compiledFailingModule();
  const envelopes = buildFailureEnvelopes(failure);
  const codes = envelopes.map((envelope) => envelope.code);
  expect(codes).toContain(CompilerErrorCode.DIAGNOSTICS);
  expect(codes).toContain(failure.diagnostics[0]!.code);
  const member = envelopes.find((envelope) => envelope.code === failure.diagnostics[0]!.code);
  expect(member?.file).toEqual(FILE);
  expect(member?.line).toEqual(failure.diagnostics[0]!.line);
  expect(member?.severity).toEqual('error');
  expect(member?.phase).toEqual('build');
});

test('the rollup-carried record (this.error projection) walks out the same way', () => {
  resetBuildExitRecords();
  const failure = compiledFailingModule();
  // The shape Vite's this.error() puts on the thrown build error (#1413).
  const rollupError = Object.assign(new Error(failure.message), {
    id: FILE,
    loc: {
      file: FILE,
      line: failure.diagnostics[0]!.line,
      column: failure.diagnostics[0]!.character,
    },
    frame: 'the rendered frame',
    diagnostics: failure.diagnostics,
  });
  const codes = buildFailureEnvelopes(rollupError).map((envelope) => envelope.code);
  expect(codes).toContain(CompilerErrorCode.DIAGNOSTICS);
  expect(codes).toContain(failure.diagnostics[0]!.code);
});

test('a coded producer failure (style plan / SSG shape) walks onto one envelope', () => {
  resetBuildExitRecords();
  const refusal = new OpenElementError('the tailwind entry is required by an admitted component', {
    code: 'OE_PRESET_TAILWIND_REQUIRED_DISABLED',
    severity: 'error',
    phase: 'build',
  });
  expect(buildFailureEnvelopes(refusal)).toEqual([
    {
      code: 'OE_PRESET_TAILWIND_REQUIRED_DISABLED',
      severity: 'error',
      phase: 'build',
      message: 'the tailwind entry is required by an admitted component',
    },
  ]);
});

test('a plain error still reports — the UNKNOWN envelope keeps the aggregate total', () => {
  resetBuildExitRecords();
  const envelopes = buildFailureEnvelopes(new Error('Cannot resolve entry module index.html'));
  expect(envelopes).toEqual([
    {
      code: ErrorCode.UNKNOWN,
      severity: 'error',
      phase: 'build',
      message: 'Cannot resolve entry module index.html',
    },
  ]);
});

test('a cause chain contributes every code, cycles included without hanging', () => {
  resetBuildExitRecords();
  const root = new OpenElementError('the sheet file is missing', {
    code: 'OE_CLIENT_BUILD_STYLE_ASSET_UNREGISTERED',
    severity: 'error',
    phase: 'build',
  });
  const mid = new OpenElementError('the client build failed', {
    code: 'OE_CLIENT_BUILD_PACKAGE_IDENTITY_UNRESOLVED',
    severity: 'error',
    phase: 'build',
    cause: root,
  });
  // A cycle: nothing may walk it forever.
  (root as { cause?: unknown }).cause = mid;
  const codes = buildFailureEnvelopes(mid).map((envelope) => envelope.code);
  expect(codes).toContain('OE_CLIENT_BUILD_STYLE_ASSET_UNREGISTERED');
  expect(codes).toContain('OE_CLIENT_BUILD_PACKAGE_IDENTITY_UNRESOLVED');
});

test('a bundler-clobbered code is never laundered into a producer code', () => {
  resetBuildExitRecords();
  // Rolldown overwrites the thrown error's `code` with its own classification
  // while the producer's severity/phase survive. The envelope keeps the
  // honest UNKNOWN code and the producer's message — never PLUGIN_ERROR.
  const clobbered = Object.assign(new Error('SSR render failed: SSG pipeline'), {
    code: 'PLUGIN_ERROR',
    severity: 'error',
    phase: 'ssr',
  });
  expect(buildFailureEnvelopes(clobbered)).toEqual([
    {
      code: ErrorCode.UNKNOWN,
      severity: 'error',
      phase: 'build',
      message: 'SSR render failed: SSG pipeline',
    },
  ]);
});

test('native scan decoding rejects other plugin errors and malformed locations', () => {
  const source = {
    code: 'PLUGIN_ERROR',
    pluginCode: 'ROUTE_SCAN_ERROR',
    plugin: 'open:core',
    hook: 'buildStart',
    severity: 'error',
    phase: 'build',
    message: 'Route scan failed',
    id: FILE,
    loc: { line: 0, column: -1 },
  };
  const failures = [source, source, new Error('another build failure')];
  expect(buildFailureEnvelopes({ errors: failures }).map((envelope) => envelope.code)).toEqual([
    'ROUTE_SCAN_ERROR',
    ErrorCode.UNKNOWN,
  ]);
  expect(buildFailureEnvelopes(source)[0]).toEqual({
    code: 'ROUTE_SCAN_ERROR',
    message: 'Route scan failed',
    severity: 'error',
    phase: 'build',
    file: FILE,
  });

  for (const other of [
    { ...source, plugin: 'author-plugin' },
    { ...source, pluginCode: 'OE_AUTHOR_ERROR' },
    { ...source, hook: 'transform' },
    { ...source, severity: 'warning' },
  ]) {
    const wrapper = Object.assign(new Error('Native build error'), { errors: [other] });
    expect(formatNativeRouteScanFailure(wrapper)).toBeUndefined();
    expect(buildFailureEnvelopes(wrapper).map((envelope) => envelope.code)).toEqual([
      ErrorCode.UNKNOWN,
    ]);
  }
});

test('the flattened record rides from the compiler boundary record (#1612)', () => {
  resetBuildExitRecords();
  const failure = compiledFailingModule();
  // What the build actually throws on rolldown-vite 8: the structured record
  // is gone; the compiler plugin recorded the envelopes at the boundary.
  recordCompilerDiagnostics(failure.diagnostics);
  const flattened = Object.assign(new Error(failure.message), { code: 'PLUGIN_ERROR' });
  const report = buildExitReport(flattened);
  const codes = report.diagnostics.map((envelope) => envelope.code);
  expect(codes, `codes: ${codes.join(', ')}`).toContain(CompilerErrorCode.DIAGNOSTICS);
  expect(codes, `codes: ${codes.join(', ')}`).toContain(failure.diagnostics[0]!.code);
  const member = report.diagnostics.find(
    (envelope) => envelope.code === failure.diagnostics[0]!.code,
  );
  expect(member?.file).toEqual(FILE);
  expect(member?.line).toEqual(failure.diagnostics[0]!.line);
  expect(member?.column).toEqual(failure.diagnostics[0]!.character);
});

test('a record that survives the boundary is not duplicated by the boundary record', () => {
  resetBuildExitRecords();
  const failure = compiledFailingModule();
  // A host that preserves custom error fields hands the walker the record;
  // the boundary record for the same failure must not double the entries.
  recordCompilerDiagnostics(failure.diagnostics);
  const carrying = Object.assign(new Error(failure.message), {
    code: CompilerErrorCode.DIAGNOSTICS,
    diagnostics: failure.diagnostics,
  });
  const report = buildExitReport(carrying);
  const oecCodes = report.diagnostics
    .map((envelope) => envelope.code)
    .filter((code) => code === failure.diagnostics[0]!.code);
  expect(oecCodes).toHaveLength(1);
});

test('the exit report is ONE aggregate: warnings and the failure, every code, honest ok', () => {
  resetBuildExitRecords();
  recordBuildDiagnostic({
    code: 'OE_PACKAGE_ADMISSION_MANIFEST_LESS',
    severity: 'warning',
    phase: 'build',
    message: 'a recorded mid-build warning',
  });
  const report = buildExitReport(compiledFailingModule());
  expect(report.format).toEqual(DIAGNOSTIC_REPORT_FORMAT);
  expect(report.ok).toEqual(false);
  const codes = report.diagnostics.map((envelope) => envelope.code);
  expect(codes).toContain('OE_PACKAGE_ADMISSION_MANIFEST_LESS');
  expect(codes).toContain(CompilerErrorCode.DIAGNOSTICS);

  // The success path with only warnings stays green-side honest.
  resetBuildExitRecords();
  recordBuildDiagnostic({
    code: 'OE_PACKAGE_ADMISSION_DYNAMIC_UNPROVEN',
    severity: 'warning',
    phase: 'build',
    message: 'warn-only build',
  });
  const warningsOnly = buildExitReport(undefined);
  expect(warningsOnly.ok).toEqual(true);
  expect(warningsOnly.diagnostics.map((envelope) => envelope.code)).toEqual([
    'OE_PACKAGE_ADMISSION_DYNAMIC_UNPROVEN',
  ]);

  // A clean build answers an empty report — the exit writes nothing.
  resetBuildExitRecords();
  expect(buildExitReport(undefined)).toEqual(diagnosticReport([]));
});

// ─── RK-10: bounded, deduped, lifecycle-scoped records ───────────────

function probeWarning(code: string, message: string): DiagnosticEnvelope {
  return { code, severity: 'warning', phase: 'build', message };
}

const PROBE_COMPILER_DIAGNOSTIC = {
  code: 'OEC9001',
  message: 'probe diagnostic',
  file: FILE,
  line: 1,
  character: 1,
};

test('a repeated warning is recorded once (a rescan cannot duplicate it)', () => {
  resetBuildExitRecords();
  const repeated = probeWarning('OE_PACKAGE_ADMISSION_MANIFEST_LESS', 'same admission warning');
  recordBuildDiagnostic(repeated);
  recordBuildDiagnostic({ ...repeated });
  expect(takeBuildDiagnostics()).toEqual([repeated]);
});

test('the warning collector is bounded and reports its overflow once', () => {
  resetBuildExitRecords();
  for (let index = 0; index < BUILD_WARNING_RECORD_CAPACITY + 3; index++) {
    recordBuildDiagnostic(probeWarning(`OE_PROBE_${index}`, `distinct warning ${index}`));
  }
  const drained = takeBuildDiagnostics();
  expect(drained).toHaveLength(BUILD_WARNING_RECORD_CAPACITY + 1);
  expect(drained.at(-1)).toMatchObject({
    code: 'OE_BUILD_DIAGNOSTICS_TRUNCATED',
    severity: 'warning',
    phase: 'build',
    message: expect.stringContaining('3 further distinct diagnostic(s)'),
  });
  // Drained: the next build starts from a fresh, empty window.
  expect(takeBuildDiagnostics()).toEqual([]);
});

test('a repeat beyond the bound counts ONE dropped distinct warning, not every occurrence', () => {
  resetBuildExitRecords();
  for (let index = 0; index < BUILD_WARNING_RECORD_CAPACITY; index++) {
    recordBuildDiagnostic(probeWarning(`OE_PROBE_${index}`, `distinct warning ${index}`));
  }
  const overflow = probeWarning('OE_PROBE_OVERFLOW', 'one warning beyond the bound');
  // The bound dropped this identity on its first occurrence; the next two are
  // repeats of the SAME dropped warning (a rescan would replay it), so the
  // truncation count must stay 1.
  recordBuildDiagnostic(overflow);
  recordBuildDiagnostic(overflow);
  recordBuildDiagnostic(overflow);
  const drained = takeBuildDiagnostics();
  expect(drained).toHaveLength(BUILD_WARNING_RECORD_CAPACITY + 1);
  expect(drained.at(-1)).toMatchObject({
    code: 'OE_BUILD_DIAGNOSTICS_TRUNCATED',
    severity: 'warning',
    phase: 'build',
    message: expect.stringContaining('1 further distinct diagnostic(s)'),
  });
});

test('a serve session clears a previous build and ignores dev writes', () => {
  resetBuildExitRecords();
  recordBuildDiagnostic(probeWarning('OE_STALE_BUILD_WARNING', 'from a previous build'));
  recordCompilerDiagnostics([PROBE_COMPILER_DIAGNOSTIC]);
  const leave = beginServeDiagnosticsScope();
  // Entering the session clears what a previous build left in BOTH records.
  expect(takeBuildDiagnostics()).toEqual([]);
  expect(takeCompilerDiagnostics()).toEqual([]);
  // Dev writes have no exit consumer — the collector ignores them instead of
  // growing a record for nobody to read.
  recordBuildDiagnostic(probeWarning('OE_DEV_SCAN_WARNING', 'recorded during a rescan'));
  expect(takeBuildDiagnostics()).toEqual([]);
  leave();
  recordBuildDiagnostic(probeWarning('OE_NEXT_BUILD_WARNING', 'after the dev server closed'));
  expect(takeBuildDiagnostics().map((envelope) => envelope.code)).toEqual([
    'OE_NEXT_BUILD_WARNING',
  ]);
});

test('leaving the last serve scope clears the session compiler record', () => {
  resetBuildExitRecords();
  const leave = beginServeDiagnosticsScope();
  recordCompilerDiagnostics([PROBE_COMPILER_DIAGNOSTIC]);
  leave();
  // The session's compiler diagnostics must not leak into a later build.
  expect(takeCompilerDiagnostics()).toEqual([]);
});

test('nested serve scopes keep the collector disabled until the last leaves', () => {
  resetBuildExitRecords();
  const first = beginServeDiagnosticsScope();
  const second = beginServeDiagnosticsScope();
  first();
  recordBuildDiagnostic(probeWarning('OE_STILL_SERVING', 'a restart kept the session open'));
  expect(takeBuildDiagnostics()).toEqual([]);
  second();
  first(); // idempotent release must not unbalance the scope count
  recordBuildDiagnostic(probeWarning('OE_AFTER_SESSIONS', 'all serve scopes left'));
  expect(takeBuildDiagnostics().map((envelope) => envelope.code)).toEqual(['OE_AFTER_SESSIONS']);
});

test('a fresh build clears both records even when the previous exit never drained', () => {
  resetBuildExitRecords();
  recordBuildDiagnostic(probeWarning('OE_UNDRAINED_BUILD_WARNING', 'a build without exit flags'));
  recordCompilerDiagnostics([PROBE_COMPILER_DIAGNOSTIC]);
  // `buildApp` calls resetBuildExitRecords() before every invocation: the next
  // build owns an empty window even when the previous report was never written.
  resetBuildExitRecords();
  expect(takeBuildDiagnostics()).toEqual([]);
  expect(takeCompilerDiagnostics()).toEqual([]);
});

test('consecutive build lifecycles report only their own diagnostics', () => {
  resetBuildExitRecords();
  recordBuildDiagnostic(probeWarning('OE_FIRST_BUILD', 'first build warning'));
  recordCompilerDiagnostics([PROBE_COMPILER_DIAGNOSTIC]);
  const firstExit = buildExitReport(
    Object.assign(new Error('the first build failed'), { code: 'PLUGIN_ERROR' }),
  );
  const firstCodes = firstExit.diagnostics.map((envelope) => envelope.code);
  expect(firstCodes).toContain('OE_FIRST_BUILD');
  expect(firstCodes).toContain(PROBE_COMPILER_DIAGNOSTIC.code);

  // A second invocation starts from an empty slate: it is neither polluted by
  // the first build's warnings nor missing its own compiler boundary record.
  resetBuildExitRecords();
  recordBuildDiagnostic(probeWarning('OE_SECOND_BUILD', 'second build warning'));
  recordCompilerDiagnostics([{ ...PROBE_COMPILER_DIAGNOSTIC, message: 'second build diagnostic' }]);
  const secondExit = buildExitReport(
    Object.assign(new Error('the second build failed'), { code: 'PLUGIN_ERROR' }),
  );
  const secondCodes = secondExit.diagnostics.map((envelope) => envelope.code);
  expect(secondCodes).toContain('OE_SECOND_BUILD');
  expect(secondCodes).toContain(PROBE_COMPILER_DIAGNOSTIC.code);
  expect(secondCodes).not.toContain('OE_FIRST_BUILD');
  const secondMembers = secondExit.diagnostics.filter(
    (envelope) => envelope.code === PROBE_COMPILER_DIAGNOSTIC.code,
  );
  expect(secondMembers.map((envelope) => envelope.message)).toEqual(['second build diagnostic']);
});

test.each(['@openelement/compiler', '@openelement/element'])(
  'missing Native peer %s points at the public @openelement/element installation',
  (name) => {
    const error = Object.assign(new Error(`Cannot find package '${name}' imported from app`), {
      code: 'ERR_MODULE_NOT_FOUND',
    });
    const [failure] = buildFailureEnvelopes(error);
    expect(failure).toMatchObject({
      code: 'OE_ADAPTER_NATIVE_PEER_MISSING',
      phase: 'build',
      severity: 'error',
      hint: expect.stringContaining('@openelement/element'),
    });
    // @openelement/compiler is workspace-private and bundled inside the public
    // element package: never suggest installing the retired standalone package.
    expect(failure?.hint).not.toContain('install --save-dev @openelement/compiler');
    expect(formatDiagnosticLine(failure!)).toContain('npm install @openelement/element');
  },
);

test('a missing transitive import keeps its original failure', () => {
  const error = Object.assign(
    new Error(
      "Cannot find package 'typescript' imported from /app/node_modules/@openelement/compiler/src/index.js",
    ),
    {
      code: 'ERR_MODULE_NOT_FOUND',
    },
  );
  expect(buildFailureEnvelopes(error)[0]).toMatchObject({
    code: ErrorCode.UNKNOWN,
    message: error.message,
  });
});
