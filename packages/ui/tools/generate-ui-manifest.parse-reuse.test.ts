/**
 * S2-07 — the UI manifest generator parses each component module ONCE.
 *
 * The generator used to parse every component up to four times through TWO
 * TypeScript entry points: `readGeneratedElementFacts` parsed the module for
 * admission (`typescriptParser.parseModule`), again inside `compileFunctionModule`,
 * again inside `compileGeneratedElementIfAdmitted`, and the authored-event
 * recognizer (`parseEvents`, the `tools/lib/typescript-ast.ts` entry) parsed it a
 * fourth time from the source text. The class branch parsed twice for the same
 * reason (observed attributes + events).
 *
 * The fix reuses one parse:
 * - `readGeneratedElementFacts` compiles the function frontend from the SAME
 *   `ParsedModule` (`compileParsedFunctionModule`) and hands that parsed module
 *   plus the frontend to the lane's internal parsed entry
 *   (`compileParsedGeneratedElementIfAdmitted`), so the component module is
 *   parsed exactly once;
 * - the admitted result carries the compiler `SourceFile`, and
 *   `parseEventsAcrossModuleClosure` reads the entry module's events from it
 *   instead of parsing the text again (helper modules are still their own
 *   files and are parsed individually);
 * - the class branch parses once in `buildMeta` and shares that `SourceFile`
 *   between `parseObservedAttributes` and `parseEvents`.
 *
 * This guard pins the parse COUNT (one compiler parse per published component)
 * and the reuse seam (the facts projection returns the very parse it used, and
 * the recognizer consumes a supplied parse instead of re-parsing text).
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test, vi } from 'vitest';
import { typescriptParser } from '../../compiler/src/internal/compiler/semantic-core/parse-module.ts';
import { parseTypeScript } from '../../../tools/lib/typescript-ast.ts';
import { buildManifest, buildManifestFromRoot, parseEvents } from './generate-ui-manifest.ts';
import { readGeneratedElementFacts } from './generated-element-facts.ts';

const TOOLS = new URL('./', import.meta.url);

/**
 * Count calls to the SECOND TypeScript entry (`parseTypeScript`) so the class
 * branch's single-parse property is pinned by a real count, not by the
 * declaration's output: a reverted `parseObservedAttributes(source)` +
 * `parseEvents(source)` pair produces the same declaration but parses twice.
 */
const parseTypeScriptCalls = vi.hoisted(() => ({ count: 0 }));
vi.mock('../../../tools/lib/typescript-ast.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../tools/lib/typescript-ast.ts')>();
  return {
    ...actual,
    parseTypeScript: (...args: Parameters<typeof actual.parseTypeScript>) => {
      parseTypeScriptCalls.count += 1;
      return actual.parseTypeScript(...args);
    },
  };
});

function admittedFixture(file: string): string {
  return readFileSync(
    new URL(`./__fixtures__/function-components/admitted/${file}`, import.meta.url),
    'utf8',
  );
}

test('the shipped manifest scan parses each component module exactly once', () => {
  const parseSpy = vi.spyOn(typescriptParser, 'parseModule');
  try {
    const manifest = buildManifest();
    // 6 published components; the projection emits one declaration each.
    expect(manifest.declarations).toHaveLength(6);
    const parsedFiles = parseSpy.mock.calls.map(([, file]) => file);
    // One compiler parse per component, and no component parsed twice. Before
    // S2-07 this was 3 per component (admission, function frontend, lane entry).
    expect(parsedFiles).toHaveLength(manifest.declarations.length);
    expect(new Set(parsedFiles).size).toEqual(parsedFiles.length);
  } finally {
    parseSpy.mockRestore();
  }
});

test('the facts projection reuses its parse and hands it to the event recognizer', () => {
  const source = admittedFixture('open-fn-card.tsx');
  const parseSpy = vi.spyOn(typescriptParser, 'parseModule');
  try {
    const read = readGeneratedElementFacts({
      file: 'open-fn-card.tsx',
      source,
      tag: 'open-fn-card',
    });
    expect(read.kind).toEqual('admitted');
    if (read.kind !== 'admitted') return;
    // ONE parse for the whole projection: admission + frontend + lane emission.
    expect(parseSpy).toHaveBeenCalledTimes(1);
    const parsed = parseSpy.mock.results[0]?.value as { sourceFile: unknown } | undefined;
    // The returned SourceFile IS the parse the projection used — not a copy and
    // not a second parse of the same text.
    expect(read.sourceFile).toBe(parsed?.sourceFile);
  } finally {
    parseSpy.mockRestore();
  }
});

test('the event recognizer consumes a supplied parse instead of re-parsing text', () => {
  const parsed = parseTypeScript(
    "<button onclick={() => this.dispatchEvent(new CustomEvent('from-parse'))}></button>",
    'parsed.tsx',
  );
  // Deliberately different text: if the recognizer re-parsed the text argument
  // it would report `from-text` instead of `from-parse`.
  const events = parseEvents(
    "<button onclick={() => this.dispatchEvent(new CustomEvent('from-text'))}></button>",
    parsed,
  );
  expect(events.map((event) => event.name)).toEqual(['from-parse']);
});

test('the generator wires the entry module parse into the closure walk', () => {
  const generatorSource = readFileSync(new URL('generate-ui-manifest.ts', TOOLS), 'utf8');
  // The function branch must forward the compiler parse to the event recognizer;
  // dropping the fourth argument silently restores the second TS entry's parse.
  expect(generatorSource).toMatch(/parseEventsAcrossModuleClosure\(/u);
  expect(generatorSource).toContain('read.sourceFile');
  // The facts projection must use the parsed entries, never the source-string
  // ones, or the lane re-parses what admission already parsed.
  const factsSource = readFileSync(new URL('generated-element-facts.ts', TOOLS), 'utf8');
  expect(factsSource).toContain('compileParsedFunctionModule(parsed,');
  expect(factsSource).toContain('compileParsedGeneratedElementIfAdmitted(parsed, frontend,');
  expect(factsSource).not.toContain('compileFunctionModule(input.source');
  expect(factsSource).not.toContain('compileGeneratedElementIfAdmitted(input.source');
});

/** A class-authored component module both class-branch AST readers recognize. */
function classFixtureSource(): string {
  return [
    '/**',
    ' * @openelement/ui open-class-fixture',
    ' *',
    ' * A fixture class component.',
    ' *',
    ' * @status stable',
    ' */',
    "@element('open-button', { root: 'shadow-open' })",
    'export class OpenClassFixture extends OpenElement {',
    '  @property({ type: Boolean }) disabled = false;',
    '  render(): unknown {',
    "    return <div part='root' onclick={() => this.dispatchEvent(new CustomEvent('changed'))}></div>;",
    '  }',
    '}',
    '',
  ].join('\n');
}

test('a class-branch fixture keeps both AST readers on the branch parse', () => {
  // The class branch is the other lane: `buildMeta` parses once and both the
  // observed-attribute reader and the event recognizer read that parse. The
  // shipped components all migrated to the generated lane, so the branch is
  // exercised from a real fixture root — the declaration must carry BOTH the
  // observed attribute and the dispatched event, which only happens when both
  // readers saw an AST.
  const classSource = classFixtureSource();
  const tempRoot = mkdtempSync(join(tmpdir(), 'ui-manifest-parse-reuse-'));
  try {
    writeFileSync(join(tempRoot, 'open-class-fixture.tsx'), classSource);
    const manifest = buildManifestFromRoot(pathToFileURL(`${tempRoot}/`));
    const [declaration] = manifest.declarations;
    expect(declaration.tagName).toEqual('open-button');
    expect(declaration.attributes.map((attribute) => attribute.name)).toContain('disabled');
    expect(declaration.events.map((event) => event.name)).toContain('changed');
    // And the class lane is NOT the generated-element projection's lane.
    expect(
      readGeneratedElementFacts({
        file: 'open-button.tsx',
        source: classSource,
        tag: 'open-button',
      }).kind,
    ).toEqual('declined');
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('the class branch parses its module exactly once for both AST readers', () => {
  // The fixture above passes whether the class branch parses once or twice:
  // both readers accept a re-parsed source. This test pins the COUNT of the
  // second TypeScript entry — re-instating `parseObservedAttributes(source)` +
  // `parseEvents(source)` in `buildMeta` makes it 2 and reds here.
  const tempRoot = mkdtempSync(join(tmpdir(), 'ui-manifest-class-parse-'));
  try {
    writeFileSync(join(tempRoot, 'open-class-fixture.tsx'), classFixtureSource());
    parseTypeScriptCalls.count = 0;
    const manifest = buildManifestFromRoot(pathToFileURL(`${tempRoot}/`));
    expect(manifest.declarations).toHaveLength(1);
    expect(parseTypeScriptCalls.count).toEqual(1);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});
