/**
 * S4-05 — the island sidecar property vocabulary has ONE owner.
 *
 * The property-table grammar (the admitted keys, the property-name identifier
 * rule, the bounded default-graph depth and the attribute-channel resolution)
 * was hand-written three times:
 *
 *   1. the compiler's static sidecar reader
 *      (`packages/compiler/src/internal/compiler/semantic-ir/generated-element/island-property-table.ts`),
 *   2. the router's build-time static scan
 *      (`packages/router/src/vite/internal/ssg/island-sidecar-literal.ts`),
 *   3. the router's runtime authoring face
 *      (`packages/router/src/authoring-island-validation.ts`).
 *
 * Three copies of the same accepted shape is three places to drift: an entry
 * one reader accepts and another refuses is the same authored source admitted
 * at build time and rejected at runtime (or the reverse).
 *
 * The vocabulary now lives in `@openelement/protocol/island`
 * (`ISLAND_PROPERTY_FIELDS`, `ISLAND_PROPERTY_NAME`,
 * `ISLAND_PROPERTY_DEFAULT_MAX_DEPTH`, `resolveIslandPropertyAttribute`).
 * This guard pins the single ownership structurally and the vocabulary
 * behaviourally; the existing consumer suites pin the readers' diagnostics.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { describe, expect, test } from 'vitest';
import {
  ISLAND_PROPERTY_DEFAULT_MAX_DEPTH,
  ISLAND_PROPERTY_FIELDS,
  ISLAND_PROPERTY_NAME,
  resolveIslandPropertyAttribute,
} from '../../packages/protocol/src/island.ts';

const ROOT = resolve(import.meta.dirname!, '../..');

/** Every `.ts` file under a repo-relative source root (recursive, POSIX-ish). */
function sourceFiles(relativeRoot: string): string[] {
  const files: string[] = [];
  const walk = (directory: string, prefix: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const relative = `${prefix}/${entry.name}`;
      if (entry.isDirectory()) walk(join(directory, entry.name), relative);
      else if (entry.name.endsWith('.ts')) files.push(relative);
    }
  };
  walk(join(ROOT, relativeRoot), relativeRoot);
  return files.sort();
}

function read(relativePath: string): string {
  return readFileSync(join(ROOT, relativePath), 'utf8');
}

const COMPILER_ROOT = 'packages/compiler/src';
const ROUTER_ROOT = 'packages/router/src';
const PROTOCOL_MODULE = 'packages/protocol/src/island.ts';

/** The three former hand-written copies. */
const FORMER_COPIES = [
  'packages/compiler/src/internal/compiler/semantic-ir/generated-element/island-property-table.ts',
  'packages/router/src/vite/internal/ssg/island-sidecar-literal.ts',
  'packages/router/src/authoring-island-validation.ts',
];

describe('S4-05: island property vocabulary has ONE owner', () => {
  test('the vocabulary is declared in the protocol module and nowhere else', () => {
    const owner = read(PROTOCOL_MODULE);
    expect(owner).toContain(
      "export const ISLAND_PROPERTY_FIELDS: ReadonlySet<string> = new Set([\n  'reflect',\n  'attribute',\n  'default',\n]);",
    );
    expect(owner).toContain(
      'export const ISLAND_PROPERTY_NAME: RegExp = /^[A-Za-z_$][A-Za-z0-9_$]*$/;',
    );
    expect(owner).toContain('export const ISLAND_PROPERTY_DEFAULT_MAX_DEPTH = 8;');
    expect(owner).toContain('export function resolveIslandPropertyAttribute(');

    // The property-series literal set (`reflect`/`attribute`/`default`) exists
    // exactly once in the two package source roots: in the owner.
    const declaringFieldSet = [...sourceFiles(COMPILER_ROOT), ...sourceFiles(ROUTER_ROOT)].filter(
      (file) => /new Set\(\[\s*'reflect'/.test(read(file)),
    );
    expect(declaringFieldSet).toEqual([]);

    // The retired local names cannot re-appear beside a consumer.
    const localDeclarations = FORMER_COPIES.flatMap((file) => {
      const text = read(file);
      return [
        /const PROPERTY_DEFAULT_MAX_DEPTH\s*=/.test(text) ? `${file}:depth` : null,
        /const ISLAND_PROPERTY_FIELDS\s*(?::[^=]+)?=/.test(text) ? `${file}:fields` : null,
        /const ISLAND_PROPERTY_NAME\s*(?::[^=]+)?=/.test(text) ? `${file}:name` : null,
        /const IDENTIFIER_NAME\s*(?::[^=]+)?=/.test(text) ? `${file}:identifier` : null,
      ].filter((entry): entry is string => entry !== null);
    });
    expect(localDeclarations).toEqual([]);

    // Every consumer imports the owner instead of re-declaring the rule.
    for (const file of FORMER_COPIES) {
      expect(read(file), file).toContain('@openelement/protocol/island');
    }
    // The typed-props name rule shares the same identifier spelling.
    expect(
      read(
        'packages/compiler/src/internal/compiler/semantic-ir/generated-element/properties-typed.ts',
      ),
    ).toContain('ISLAND_PROPERTY_NAME');
  });

  test('the vocabulary is the documented accepted shape', () => {
    expect([...ISLAND_PROPERTY_FIELDS].sort()).toEqual(['attribute', 'default', 'reflect']);
    expect(ISLAND_PROPERTY_DEFAULT_MAX_DEPTH).toBe(8);

    for (const name of ['label', 'itemCount', '_private', '$ref', 'a1']) {
      expect(ISLAND_PROPERTY_NAME.test(name), name).toBe(true);
    }
    for (const name of ['1label', 'item-count', 'with space', '', 'a.b']) {
      expect(ISLAND_PROPERTY_NAME.test(name), name).toBe(false);
    }
  });

  test('the attribute-channel resolution is ONE rule (omitted/false/string)', () => {
    // Omitted: the property name derives the kebab attribute (class-lane rule).
    expect(resolveIslandPropertyAttribute('itemCount', undefined)).toBe('item-count');
    // `false` (and a reader's already-null channel) means no attribute channel.
    expect(resolveIslandPropertyAttribute('label', false)).toBeNull();
    expect(resolveIslandPropertyAttribute('label', null)).toBeNull();
    // An explicit spelling is lowercased; safety screening is the caller's
    // canonical `isSafeAttributeName` step.
    expect(resolveIslandPropertyAttribute('label', 'DATA-Label')).toBe('data-label');
  });

  test('the bounding rule is the one the readers measure with', () => {
    // The static and runtime readers used the same literal bound; pinning the
    // number here keeps a future change to the vocabulary from silently
    // changing only one reader's admitted depth.
    const owner = read(PROTOCOL_MODULE);
    expect(owner.match(/ISLAND_PROPERTY_DEFAULT_MAX_DEPTH = 8/g)).toHaveLength(1);
    expect(
      read('packages/router/src/authoring-island-validation.ts').includes(
        'ISLAND_PROPERTY_DEFAULT_MAX_DEPTH',
      ),
    ).toBe(true);
    expect(
      read('packages/router/src/vite/internal/ssg/island-sidecar-literal.ts').includes(
        'ISLAND_PROPERTY_DEFAULT_MAX_DEPTH',
      ),
    ).toBe(true);
    expect(
      read(
        'packages/compiler/src/internal/compiler/semantic-ir/generated-element/island-property-table.ts',
      ).includes('ISLAND_PROPERTY_DEFAULT_MAX_DEPTH'),
    ).toBe(true);
  });
});

// Keep the guard honest about the working directory it resolved.
test('the guard resolved the repository root', () => {
  expect(process.cwd()).toBeDefined();
  expect(read('packages/protocol/package.json')).toContain('@openelement/protocol');
});
