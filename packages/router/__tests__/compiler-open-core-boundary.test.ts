/**
 * @openelement/router — open:core ↔ @openelement/compiler
 * integration boundary.
 *
 * The Element compiler lives in @openelement/compiler (the #1557 package split
 * after 1.0 Alpha convergence); the Router-side open:core transform hook stays
 * here until the Router tooling phase. Alpha16 retired the class lane, so the
 * hook now asks the surviving admission lanes in turn — the generated Native
 * Custom Element lane (when the host resolved a site fact) and the server
 * function component lane — and a module neither lane owns passes through
 * untouched. These tests pin the adapter half of the boundary:
 *   - open:core returns the compiler's real Source Map v3 as its `map` output
 *     and the served code carries no inline map comment, so the pipeline
 *     still carries exactly one map story. The class lane that embedded an
 *     inline map for the boundary to strip is gone; the surviving lane tested
 *     here is the server function lane, because the generated lane builds its
 *     map from an authored source the dev transform does not pass.
 *   - open:core only reaches modules an admission lane owns: a module that
 *     merely mentions the retired `@element(` marker — here only inside a
 *     string literal and a comment — is not compiled, because no surviving
 *     lane owns it.
 *   - the compiler's refusals reach the host as the ONE structured record
 *     (`{id, loc, frame, diagnostics}`), never as a pre-joined message, so the
 *     dev overlay underlines the authored line and a programmatic consumer
 *     reads the location instead of parsing it back out of a string.
 */

import { expect, test } from 'vitest';
import { eachMapping, TraceMap } from '@jridgewell/trace-mapping';
import type { Plugin } from 'vite';
import { createOpenPlugin } from '../src/vite/plugin.ts';

// A route module owned by the server function lane. The module path is outside
// the islands directory on purpose: no generated-element site fact can match
// it, so the transform must answer through the server lane (a generated island
// would be the other surviving lane, and its map needs a site fact plus an
// authored source that the dev transform does not supply).
const FILE = '/project/app/routes/boundary-page.tsx';
const SOURCE = [
  'export function BoundaryPage(props: { title: string }) {',
  '  return <main title={props.title}>boundary page</main>;',
  '}',
].join('\n');

interface TransformContext {
  // Vite's `this.error()` takes a string or a Rollup error object; the
  // compiler adapter passes the structured form since #1413.
  error(error: string | { message: string }): never;
}

function failingContext(): TransformContext {
  return {
    error(error: string | { message: string }): never {
      throw new Error(typeof error === 'string' ? error : error.message);
    },
  };
}

function coreTransform(): (
  this: TransformContext,
  code: string,
  id: string,
) => Promise<{ code: string; map?: { mappings: string } } | string | null> {
  const core = createOpenPlugin().find((plugin: Plugin) => plugin.name === 'open:core');
  expect(core, 'open:core plugin must be registered').toBeTruthy();
  expect(
    typeof core.transform === 'function',
    'open:core must expose a transform hook',
  ).toBeTruthy();
  return core.transform as unknown as ReturnType<typeof coreTransform>;
}

test('open:core hands the real map to Vite without a double map story', async () => {
  const transformed = await coreTransform().call(failingContext(), SOURCE, FILE);
  expect(
    transformed !== null && typeof transformed === 'object',
    'open:core must return code+map',
  ).toBeTruthy();
  expect(
    transformed.code.includes('sourceMappingURL'),
    'no inline map comment may survive the boundary',
  ).toEqual(false);
  expect(transformed.map, 'open:core must return the real map object').toBeTruthy();
  expect(transformed.map!.mappings).not.toEqual('');

  // The returned map ties every generated segment back to the authored TSX.
  const trace = new TraceMap(transformed.map as never);
  expect(
    (transformed.map as { sources?: string[] }).sources,
    'map must name the authored module as its only source',
  ).toEqual([FILE]);
  const originalLines = new Set<number>();
  eachMapping(trace, (mapping) => {
    expect(mapping.source).toEqual(FILE);
    if (mapping.originalLine !== null) originalLines.add(mapping.originalLine);
  });
  expect(originalLines.size > 0, 'map must carry segments').toBeTruthy();
  expect(
    originalLines.has(2),
    'map must resolve segments to the authored JSX return line',
  ).toBeTruthy();
});

test('open:core leaves a module that only mentions the retired @element marker untouched', async () => {
  // A decorator application appears only inside a string literal and comments.
  // The class grammar that used to read this marker is retired, and the two
  // surviving lanes both decline the module (no island sidecar, no admitted
  // function component), so the transform passes it through instead of
  // failing the build or resurrecting a class compile.
  const mentionOnly = [
    'const docs = "decorate with @element(\'oe-string\') to opt in";',
    "// @element('oe-line-comment') is what a real opt-in looks like",
    'export class MentionOnly {',
    '  render() { return <div>not compiled</div>; }',
    '}',
  ].join('\n');
  expect(
    await coreTransform().call(
      failingContext(),
      mentionOnly,
      '/project/app/components/mention.tsx',
    ),
  ).toEqual(null);
});

// REMOVED ROW — `open:core compiles an aliased decorator binding the same way as
// the canonical one`.
//
// That row pinned the class lane's TWO-STAGE admission: a prefilter matched the
// decorator-application shape and the semantic core decided binding provenance,
// so `import { element as defineElement }` had to survive the prefilter or the
// core would never admit a legal module. Alpha16 deleted the decorator frontend
// together with `compileElementModule`, so no alias can "reach" a compile any
// more: there is no decorator admission left for an alias to agree with. The
// row is reported, not rewritten — its whole subject (decorator binding
// provenance at the Router host) is gone, and the surviving lanes admit on
// different evidence (a sidecar plus a site fact, or an exported JSX function).

/** A context that records what `this.error()` was handed, the way Rollup does. */
function recordingContext(): { error: unknown[]; context: TransformContext } {
  const error: unknown[] = [];
  return {
    error,
    context: {
      error(value: string | { message: string }): never {
        error.push(value);
        throw new Error(typeof value === 'string' ? value : value.message);
      },
    },
  };
}

test('open:core compiles a server component with a local value', async () => {
  const source = [
    'export function BoundaryPage() {',
    '  const late = 1;',
    '  return <div>{late}</div>;',
    '}',
  ].join('\n');
  const transformed = await coreTransform().call(failingContext(), source, FILE);
  expect(transformed && typeof transformed === 'object' ? transformed.code : transformed).toContain(
    '__t(late)',
  );
});

test('open:core reports the compiler’s structured diagnostic, not a bare message', async () => {
  // A server-lane DOM spread is refused at the spread syntax. The Router host
  // carries the compiler's exact record through the adapter boundary (#1413).
  const authoredLine = '  return <div {...attrs}>invalid spread</div>;';
  const broken = [
    'export function BoundaryBroken() {',
    '  const attrs = { id: "broken" };',
    authoredLine,
    '}',
  ].join('\n');
  const { error, context } = recordingContext();
  await expect(coreTransform().call(context, broken, FILE)).rejects.toThrow(/OEC9011/);
  expect(error).toHaveLength(1);
  expect(error[0]).toMatchObject({
    id: FILE,
    loc: { file: FILE, line: 3, column: 15 },
    frame: expect.stringContaining(authoredLine),
    diagnostics: [{ code: 'OEC9011', file: FILE, line: 3, character: 15 }],
  });
  expect((error[0] as { frame: string }).frame).toMatch(/\^+$/m);
});

test('open:core preserves a block arrow export and rejects bad JSX at its authored location', async () => {
  const source = [
    'export const BoundaryPage = (props: { visible: boolean }) => {',
    '  const local = "text";',
    '  return props.visible ? <div>{local}</div> : local;',
    '};',
  ].join('\n');
  const transformed = await coreTransform().call(failingContext(), source, FILE);
  expect(transformed).toMatchObject({
    code: expect.stringContaining('export const BoundaryPage = (props: { visible: boolean }) => {'),
  });
  const badLine = '  return props.visible ? <div {...local} /> : local;';
  const broken = source.replace('  return props.visible ? <div>{local}</div> : local;', badLine);
  const { error, context } = recordingContext();
  await expect(coreTransform().call(context, broken, FILE)).rejects.toThrow(/OEC9011/);
  expect(error).toEqual([
    expect.objectContaining({
      loc: { file: FILE, line: 3, column: 31 },
      frame: expect.stringContaining(badLine),
      diagnostics: [expect.objectContaining({ code: 'OEC9011', line: 3, character: 31 })],
    }),
  ]);
});
