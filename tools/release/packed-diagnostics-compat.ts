import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runConsumer } from './consumer-packaged-shared.ts';

/** Both caller forms use the installed package exactly as outside TypeScript consumers do. */
const SOURCE = `
import {
  DIAGNOSTIC_REPORT_FORMAT,
  DiagnosticReportParseError,
  type DiagnosticPhase,
  type DiagnosticReport,
  type DiagnosticSeverity,
  type ParsedDiagnosticReport,
  parseDiagnosticReport,
  serializeDiagnosticReport,
} from '@openelement/protocol/diagnostics';

type Equal<Left, Right> = (<T>() => T extends Left ? 1 : 2) extends
  (<T>() => T extends Right ? 1 : 2) ? true : false;
type Expect<Value extends true> = Value;
type HistoricalReturn = Expect<Equal<ReturnType<typeof parseDiagnosticReport>, DiagnosticReport>>;
type HistoricalArguments = Expect<Equal<Parameters<typeof parseDiagnosticReport>, [text: string]>>;

const labels: Record<DiagnosticSeverity, string> = { error: 'Error', warning: 'Warning', info: 'Info' };
function verifyLegacySource(text: string): readonly [DiagnosticPhase, string, DiagnosticReport] {
  const report: DiagnosticReport = parseDiagnosticReport(text);
  const { phase, severity } = parseDiagnosticReport(text).diagnostics[0]!;
  const label = labels[severity];
  switch (severity) {
    case 'error':
    case 'warning':
    case 'info':
      return [phase, label, report];
    default: {
      const exhaustive: never = severity;
      throw new Error(String(exhaustive));
    }
  }
}

const known = JSON.stringify({
  format: DIAGNOSTIC_REPORT_FORMAT,
  ok: false,
  diagnostics: [{ code: 'KNOWN', severity: 'error', phase: 'build', message: 'known' }],
});
const [knownPhase, knownLabel, knownReport] = verifyLegacySource(known);
if (knownPhase !== 'build' || knownLabel !== 'Error' ||
    serializeDiagnosticReport(knownReport) !== known || parseDiagnosticReport.length !== 1) {
  throw new Error('Historical diagnostics parser contract changed');
}

const future = JSON.stringify({
  format: DIAGNOSTIC_REPORT_FORMAT,
  ok: false,
  diagnostics: [{
    code: 'FUTURE',
    severity: 'fatal',
    phase: 'bundle',
    message: 'future',
    additional: { action: 'retry' },
  }],
});
const open = parseDiagnosticReport(future, { openVocabulary: true });
type OpenReturn = Expect<Equal<typeof open, ParsedDiagnosticReport>>;
type OpenSeverity = Expect<Equal<ParsedDiagnosticReport['diagnostics'][number]['severity'], string>>;
type OpenPhase = Expect<Equal<ParsedDiagnosticReport['diagnostics'][number]['phase'], string>>;
const entry = open.diagnostics[0]!;
if (open.ok || entry.severity !== 'fatal' || entry.phase !== 'bundle' ||
    serializeDiagnosticReport(open) !== future ||
    serializeDiagnosticReport(parseDiagnosticReport(future)) !== future) {
  throw new Error('Packed diagnostics parser lost future vocabulary or fields');
}
for (const text of [future.slice(0, -1), known.replace('"ok":false', '"ok":true')]) {
  for (const parse of [parseDiagnosticReport, (value: string) =>
    parseDiagnosticReport(value, { openVocabulary: true })]) {
    try {
      parse(text);
    } catch (error) {
      if (error instanceof DiagnosticReportParseError) continue;
      throw error;
    }
    throw new Error('Packed diagnostics parser accepted a malformed or contradictory report');
  }
}
`;

/** Prove the declarations and the shared wire parser from the packed consumer. */
export async function qualifyPackedDiagnosticsCompatibility(
  starter: string,
  consumerRoot: string,
): Promise<void> {
  // The surrounding packed consumer installed Protocol as a direct dependency.
  const directory = await mkdtemp(join(consumerRoot, '.diagnostics-contract-'));
  const file = join(directory, 'consumer.mts');
  try {
    await writeFile(file, SOURCE);
    const types = await runConsumer(
      'pnpm',
      [
        'exec',
        'tsc',
        '--ignoreConfig',
        '--noEmit',
        '--strict',
        '--noUncheckedIndexedAccess',
        '--target',
        'ES2022',
        '--module',
        'NodeNext',
        '--moduleResolution',
        'NodeNext',
        file,
      ],
      starter,
    );
    if (!types.success) throw new Error('Packed diagnostics types failed:\n' + types.output);

    const wire = await runConsumer('node', [file], starter);
    if (!wire.success)
      throw new Error('Packed diagnostics wire compatibility failed:\n' + wire.output);
    console.log('Packed diagnostics compatibility passed (historical and open vocabulary).');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
