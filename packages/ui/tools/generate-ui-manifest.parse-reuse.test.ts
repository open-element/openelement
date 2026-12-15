// S2-07: reuse the compiler parse for the declaration and event recognizer.
import { readFileSync } from 'node:fs';
import { expect, test, vi } from 'vitest';
import { typescriptParser } from '../../compiler/src/internal/compiler/semantic-core/parse-module.ts';
import { parseTypeScript } from '../../../tools/lib/typescript-ast.ts';
import { buildManifest, parseEvents } from './generate-ui-manifest.ts';
import { readGeneratedElementFacts } from './generated-element-facts.ts';

const TOOLS = new URL('./', import.meta.url);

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
