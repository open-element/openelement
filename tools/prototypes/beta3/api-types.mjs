import ts from 'typescript';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

// Compile the actual draft types, so the example and its check share one source.
const doc = await readFile('docs/spec/05-public-api.md', 'utf8');
const actions = doc.match(/type SingleActionData<[\s\S]*?\n```/);
const failure = doc.match(/export interface ActionFailure<[\s\S]*?\n}/);
assert.ok(actions && failure, 'Missing API draft types');
const source =
  failure[0] +
  '\n' +
  actions[0].replace(/\n```$/, '') +
  `
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends
  (<T>() => T extends B ? 1 : 2) ? true : false;
type Assert<T extends true> = T;
type Plain = Assert<Equal<ActionData<() => { ok: true }>, { ok: true }>>;
type Failed = Assert<Equal<ActionData<() => Promise<ActionFailure<{ error: string }>>>, { error: string }>>;
type Mixed = Assert<Equal<ActionData<() => Promise<Response | ActionFailure<{ error: string }> | { ok: true }>>,
  { error: string } | { ok: true }>>;
type Named = Assert<Equal<ActionData<{ create: () => { id: number }; remove: () => ActionFailure<{ removed: true }> }>,
  { id: number } | { removed: true }>>;
type RedirectOnly = Assert<Equal<ActionData<() => Response>, never>>;
`;
const file = 'beta3-api-probe.mts';
const options = {
  strict: true,
  noEmit: true,
  skipLibCheck: true,
  types: [],
  target: ts.ScriptTarget.ES2022,
};
const host = ts.createCompilerHost(options);
const read = host.readFile.bind(host);
const exists = host.fileExists.bind(host);
host.readFile = (path) => (path === file ? source : read(path));
host.fileExists = (path) => path === file || exists(path);
const program = ts.createProgram([file], options, host);
const errors = ts.getPreEmitDiagnostics(program);
if (errors.length) {
  console.error(
    ts.formatDiagnosticsWithColorAndContext(errors, {
      getCurrentDirectory: () => process.cwd(),
      getCanonicalFileName: (path) => path,
      getNewLine: () => '\n',
    }),
  );
  process.exitCode = 1;
} else console.log('Beta 3 ActionData draft type checks passed.');
