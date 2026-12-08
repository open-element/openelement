/**
 * V1-04 — ONE URL-scheme character-reference decoder.
 *
 * The Router server-runtime's document bootstrap reads raw attribute text and
 * decides whether a navigation can run authored script. It used to carry a
 * narrower private decode next to the protocol's frame-attribute decoder
 * (`@openelement/protocol/stream-frame-policy`), so the two admission surfaces
 * could disagree about the same obfuscated URL. Both now read the ONE
 * standard-faithful decoder; the behavioral corpus lives in
 * `packages/element/__tests__/stream-frame-policy.test.ts` (and the Router
 * consumer form in `client-document-resources.test.ts`), so this guard pins
 * the ownership boundary that keeps them one implementation:
 *
 *   1. the bootstrap imports the shared decoder and defines no private copy,
 *   2. no other server-runtime module re-introduces an entity-decoding rule,
 *   3. the shared decode feeds the browser-visible protocol read (a concrete
 *      parity check through `URL.parse`, the same call the bootstrap makes).
 */
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { decodeUrlSchemeCharacterReferences } from '@openelement/protocol/stream-frame-policy';

const APP_URL = new URL('../src/vite/internal/server-runtime/app.ts', import.meta.url);
const SERVER_RUNTIME_DIR = new URL('../src/vite/internal/server-runtime/', import.meta.url);

/** The browser-visible protocol of a raw attribute value, decoded. */
function decodedProtocol(raw: string): string | null {
  return URL.parse(decodeUrlSchemeCharacterReferences(raw))?.protocol ?? null;
}

test('the document bootstrap consumes the protocol decoder and defines no private copy', async () => {
  const source = await readFile(APP_URL, 'utf8');
  expect(source).toContain(
    "import { decodeUrlSchemeCharacterReferences } from '@openelement/protocol/stream-frame-policy';",
  );
  // The retired local rule: a private character-reference regex / named table.
  expect(source).not.toMatch(/&colon;/u);
  expect(source).not.toMatch(/URL_SCHEME_CHARACTER/u);
  expect(source).not.toMatch(/&\(\?:#/u);
});

test('no server-runtime module re-introduces an entity-decoding rule', async () => {
  const files = (await readdir(SERVER_RUNTIME_DIR)).filter((entry) => entry.endsWith('.ts')).sort();
  const offenders: string[] = [];
  for (const file of files) {
    const source = await readFile(join(SERVER_RUNTIME_DIR.pathname, file), 'utf8');
    // The decoder's own facility the bootstrap shares lives in protocol; a
    // second decode in this directory is the divergence this row forbids.
    if (file !== 'app.ts' && /&colon;|&NewLine;|&#\[xX\]|\[0-9a-fA-F\]\+/u.test(source)) {
      offenders.push(file);
    }
  }
  expect(offenders).toEqual([]);
});

test('the shared decode decides the browser-visible protocol it admits', () => {
  const corpus: Array<[string, string | null]> = [
    ['javascript:alert(1)', 'javascript:'],
    ['java&Tab;script:alert(1)', 'javascript:'],
    ['java&#9;script:alert(1)', 'javascript:'],
    ['j&#10avascript:alert(1)', 'javascript:'],
    ['java&#x0a;script:alert(1)', 'javascript:'],
    ['javascript&colon;alert(1)', 'javascript:'],
    ['javascript&#58;alert(1)', 'javascript:'],
    ['javascript&#x3A;alert(1)', 'javascript:'],
    // Parser-faithful non-matches: greedy hex runs and semicolon-less named
    // references never land a scheme delimiter.
    ['javascript&#X3Aalert(1)', null],
    ['javascript&colonalert(1)', null],
    ['/article?lang=en&amp;page=2', null],
  ];
  for (const [raw, expected] of corpus) {
    expect(decodedProtocol(raw), raw).toEqual(expected);
  }
});
