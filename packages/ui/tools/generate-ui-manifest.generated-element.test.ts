import { readGeneratedElementFacts } from './generated-element-facts.ts';
import {
  buildManifest,
  buildManifestFromRoot,
  componentPolicy,
  type GeneratedElementTagResolver,
  parseEvents,
} from './generate-ui-manifest.ts';
import { buildCustomElementsManifest, validateCustomElementsManifest } from './generate-cem.ts';
import { compileGeneratedElementIfAdmitted } from '../../compiler/src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { formatJson } from '@openelement/element/internal/build-utils';
import { expect, test, vi } from 'vitest';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { parseTypeScript } from '../../../tools/lib/typescript-ast.ts';
import { typescriptParser } from '../../compiler/src/internal/compiler/semantic-core/parse-module.ts';

const UI_ROOT = new URL('../', import.meta.url);
const FIXTURES = join(import.meta.dirname, '__fixtures__', 'function-components');
const ADMITTED = join(FIXTURES, 'admitted');

const FIXTURE_TAGS: ReadonlyMap<string, string> = new Map([
  ['open-fn-card.tsx', 'open-fn-card'],
  ['open-fn-panel.tsx', 'open-fn-panel'],
  // Stand-in host fact for the intentionally refused fixture; scanning the
  // whole tree must surface the lane's coded refusal, not skip the file.
  ['open-fn-no-sidecar.tsx', 'open-fn-no-sidecar'],
]);

const fixtureSites: GeneratedElementTagResolver = (file) => FIXTURE_TAGS.get(file) ?? null;

const PUBLISHED_TAGS = [
  'open-button',
  'open-input',
  'open-theme-toggle',
  'open-code-block',
  'open-dialog',
  'open-dropdown',
] as const;

function readFixture(file: string): string {
  return readFileSync(join(ADMITTED, file), 'utf8');
}

test('the retired class authoring path cannot produce a package declaration', () => {
  const classSource = [
    '/**',
    ' * @status stable',
    ' */',
    "@element('open-button', { root: 'shadow-open' })",
    'export class XLegacy extends OpenElement {',
    '  render(): unknown {',
    '    return <div>legacy</div>;',
    '  }',
    '}',
    '',
  ].join('\n');
  expect(
    readGeneratedElementFacts({ file: 'open-button.tsx', source: classSource, tag: 'x' }),
  ).toEqual({
    kind: 'declined',
  });

  const tempRoot = mkdtempSync(join(tmpdir(), 'ui-manifest-class-'));
  try {
    writeFileSync(join(tempRoot, 'open-button.tsx'), classSource);
    expect(() =>
      buildManifestFromRoot(pathToFileURL(`${tempRoot}/`), {
        site: () => 'open-button',
      }),
    ).toThrow('open-button.tsx');
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('the fixture module really emits the named class the projection uses', () => {
  const source = readFixture('open-fn-card.tsx');
  // Consumer form: the real lane entry emits the fixture module, and the
  // projection's identity is that emitted artifact's named export (the
  // projection reads the export table; it carries no copy of the naming rule).
  const compiled = compileGeneratedElementIfAdmitted(source, 'open-fn-card.tsx', {
    site: { tag: 'open-fn-card' },
  });
  expect(compiled).not.toBeNull();
  const code = compiled!.code;
  expect(code).toContain('export default __oeFnCardElement;');
  expect(code).toContain('export { __oeFnCardElement as FnCardElement };');
  expect(code).toContain('export const __oeElementTag = "open-fn-card";');

  const read = readGeneratedElementFacts({ file: 'open-fn-card.tsx', source, tag: 'open-fn-card' });
  if (read.kind !== 'admitted') {
    throw new Error(`expected admission, got '${read.kind}'`);
  }
  expect(read.facts.className).toEqual('FnCardElement');
  expect(read.facts.exportName).toEqual('FnCardElement');
});

test('the fixture root is not part of the shipped manifest (tracked bytes unchanged)', () => {
  const fixtureManifest = buildManifestFromRoot(pathToFileURL(`${ADMITTED}/`), {
    site: fixtureSites,
  });
  expect(fixtureManifest.declarations.map((declaration) => declaration.tagName).sort()).toEqual([
    'open-fn-card',
    'open-fn-panel',
  ]);
  // Fixture declarations are emitted-class declarations: no authored-class
  // superclass, no delivery policy (a fixture root supplies no policy row) and
  // no invented events (the fixture constructs a CustomEvent in a helper but
  // never dispatches it).
  for (const declaration of fixtureManifest.declarations) {
    expect(declaration.superclassName).toBeUndefined();
    expect(declaration.events).toBeUndefined();
    expect(declaration.openElement?.ssr).toBeUndefined();
    expect(declaration.openElement?.dsd).toBeUndefined();
    expect(declaration.openElement?.layer).toBeUndefined();
    expect(declaration.openElement?.hydrate).toBeUndefined();
    expect(declaration.openElement?.status).toBeUndefined();
    expect(declaration.openElement?.tailwind).toBeUndefined();
  }

  const shipped = buildManifest();
  expect(shipped.declarations.map((declaration) => declaration.tagName).sort()).toEqual(
    [...PUBLISHED_TAGS].sort(),
  );
  for (const tag of FIXTURE_TAGS.values()) {
    expect(shipped.declarations.map((declaration) => declaration.tagName)).not.toContain(tag);
  }
  // The tracked manifest is byte-identical to a fresh in-memory build.
  expect(formatJson(shipped)).toEqual(
    readFileSync(new URL('src/generated-manifest.json', UI_ROOT), 'utf8'),
  );
  // ... and the no-argument build (a scan with no host facts) now fails loud on
  // the generated component instead of silently projecting nothing for it.
  expect(() => buildManifestFromRoot(new URL('src/', UI_ROOT))).toThrow(
    /needs a host-supplied generated-element site fact/,
  );
});

test('the tracked CEM is unchanged and carries no public superclass for any component', () => {
  const projected = buildCustomElementsManifest();
  validateCustomElementsManifest(projected);
  expect(formatJson(projected)).toEqual(
    readFileSync(new URL('custom-elements.json', UI_ROOT), 'utf8'),
  );
  expect(projected.modules).toHaveLength(PUBLISHED_TAGS.length);
  for (const module of projected.modules) {
    expect(module.kind).toEqual('javascript-module');
    for (const declaration of module.declarations) {
      expect(declaration.kind).toEqual('class');
      expect(declaration.customElement).toEqual(true);
      expect(
        'superclass' in declaration,
        `${String(declaration.tagName)} must not name a public superclass`,
      ).toEqual(false);
    }
  }
});

test('a missing or malformed authored @status tag fails the manifest build closed (S2-01)', () => {
  // The shipped scan supplies a policy host because stability is a published
  // package decision; the fixture module is admitted by the real generated lane
  // and only its authored `@status` line varies. A fixture root WITHOUT a policy
  // stays tagless (pinned by the "fixture root is not part of the shipped
  // manifest" row above); this row pins the published-component half.
  const fixtureSource = readFixture('open-fn-card.tsx');
  const tempRoot = mkdtempSync(join(tmpdir(), 'ui-manifest-status-'));
  const host = {
    site: (() => 'open-button') as GeneratedElementTagResolver,
    policy: componentPolicy,
  };
  const writeRoot = (source: string): void => {
    writeFileSync(join(tempRoot, 'open-button.tsx'), source);
  };
  try {
    // Missing tag: no stability decision, so the build refuses and names the file.
    writeRoot(fixtureSource);
    expect(() => buildManifestFromRoot(pathToFileURL(`${tempRoot}/`), host)).toThrow(
      /open-button\.tsx must declare its authored stability row/u,
    );
    // Near-misses are malformed, not stable: the old error message's
    // `@status stable|experimental` spelling (and a hyphenated suffix) must not
    // be pasted into a component and silently publish `stable`.
    for (const malformed of ['@status stable|experimental', '@status stable-ish', '@status beta']) {
      writeRoot(`/**\n * ${malformed}\n */\n${fixtureSource}`);
      expect(() => buildManifestFromRoot(pathToFileURL(`${tempRoot}/`), host)).toThrow(
        /open-button\.tsx must declare its authored stability row/u,
      );
    }
    // An exact tag publishes the authored status, not a default.
    writeRoot(`/**\n * @status experimental\n */\n${fixtureSource}`);
    const manifest = buildManifestFromRoot(pathToFileURL(`${tempRoot}/`), host);
    expect(manifest.declarations).toHaveLength(1);
    expect(manifest.declarations[0]?.openElement?.status).toEqual('experimental');
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('a refused function module in a scanned root fails loudly with the compiler code', () => {
  // Scanning the whole fixture tree includes the module without the island
  // sidecar: the generator must throw the lane's coded refusal instead of
  // silently dropping that file from the manifest.
  expect(() =>
    buildManifestFromRoot(pathToFileURL(`${FIXTURES}/`), { site: fixtureSites }),
  ).toThrow(/OEIR_GENERATED_ELEMENT_MISSING_SITE_MARKER/);
});

test('a function module without a host site fact keeps the fail-loud skip', () => {
  // Phase 1 has no live tag source: the shipped scan supplies no site fact, so
  // a function-shaped module there is still refused, not silently dropped.
  expect(() => buildManifestFromRoot(pathToFileURL(`${ADMITTED}/`))).toThrow(
    /needs a host-supplied generated-element site fact/,
  );
});

// S2-07: reuse the compiler parse for the declaration and event recognizer.

const TOOLS = new URL('./', import.meta.url);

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
  const source = readFixture('open-fn-card.tsx');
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
  const factsSource = readFileSync(
    new URL('../../compiler/tools/inspect-element.ts', TOOLS),
    'utf8',
  );
  expect(factsSource).toContain('compileParsedFunctionModule(parsed,');
  expect(factsSource).toContain('compileParsedGeneratedElementIfAdmitted(parsed, frontend,');
  expect(factsSource).not.toContain('compileFunctionModule(input.source');
  expect(factsSource).not.toContain('compileGeneratedElementIfAdmitted(input.source');
});
