/**
 * S5-03 boundary matrix: the ONE built-HTML parser.
 *
 * The dist gates and Site post-processing tools used to carry six divergent
 * regex grammars over the emitted documents (double-quote-only readers, exact
 * attribute-order readers, `data-href=` substring matches, script bodies
 * scanned as documents). This suite pins the parser's positive grammar (all
 * legal quoting forms, `>` inside values, boolean attributes, case folding,
 * raw script bodies) and its fail-soft negatives, and asserts the migrated
 * gates actually consume it.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { stripComments } from './text.ts';
import {
  attributeValue,
  findElements,
  findScriptElements,
  findTags,
  findTagsNamed,
  hasAttribute,
  highlightedCodeText,
  inlineResource,
} from './built-html.ts';

test('highlighted commands preserve text across nested spans and reject other elements', () => {
  const code = '<code><span title="a > b"><span>npm</span> install</span>\nnext</code>';
  expect(highlightedCodeText(code)).toBe('npm install\nnext');
  expect(() => highlightedCodeText('<SCRIPT>npm install</SCRIPT>')).toThrow();
});

const repoRoot = join(import.meta.dirname!, '..', '..');

function read(relativePath: string): Promise<string> {
  return readFile(join(repoRoot, relativePath), 'utf8');
}

test('S5-03: attribute quoting forms are one grammar', () => {
  const html = [
    '<link rel="stylesheet" href="/a.css">',
    "<link rel='stylesheet' href='/b.css'>",
    '<link rel=stylesheet href=/c.css>',
    '<link rel = "stylesheet" href = "/d.css" data-flag>',
    '<meta content="a > b" name="description">',
  ].join('\n');
  const links = findTagsNamed(html, 'link');
  expect(links.map((tag) => attributeValue(tag, 'href'))).toEqual([
    '/a.css',
    '/b.css',
    '/c.css',
    '/d.css',
  ]);
  expect(links.every((tag) => attributeValue(tag, 'rel') === 'stylesheet')).toBeTruthy();
  expect(hasAttribute(links[3]!, 'data-flag')).toBeTruthy();
  expect(attributeValue(links[3]!, 'data-flag')).toEqual('');
  const description = findTagsNamed(html, 'meta')[0]!;
  expect(attributeValue(description, 'content')).toEqual('a > b');
});

test('S5-03: tag names and attribute names are case-insensitive', () => {
  const tags = findTagsNamed('<LINK REL="stylesheet" HREF="/x.css">', 'link');
  expect(tags.length).toEqual(1);
  expect(attributeValue(tags[0]!, 'href')).toEqual('/x.css');
  expect(tags[0]!.name).toEqual('link');
});

test('S5-03: only real attributes count (no href/src substring match)', () => {
  const html = '<a data-href="/not-a-link" href="/real">x</a><img srcset="/a.png 1x">';
  const tags = findTags(html);
  const anchor = tags.find((tag) => tag.name === 'a')!;
  expect(attributeValue(anchor, 'href')).toEqual('/real');
  const img = tags.find((tag) => tag.name === 'img')!;
  expect(attributeValue(img, 'src')).toBeUndefined();
  expect(attributeValue(img, 'srcset')).toEqual('/a.png 1x');
});

test('S5-03: tag-name prefixes are not tags', () => {
  const tags = findTags('<linkage data-x="1"><links><link rel="stylesheet" href="/a.css">');
  expect(tags.map((tag) => tag.name)).toEqual(['linkage', 'links', 'link']);
});

test('S5-03: script bodies are raw text, never document tags', () => {
  const html = [
    '<script type="module" src="/entry.js"></script>',
    '<script type="application/json" id="catalogue">[["my-counter","hydrate"]]</script>',
    '<script>const tpl = "<link rel=\\"stylesheet\\" href=\\"/fake.css\\">";</script>',
  ].join('\n');
  const scripts = findScriptElements(html);
  expect(scripts.length).toEqual(3);
  expect(scripts[0]!.attributes.get('src')).toEqual('/entry.js');
  expect(scripts[1]!.content).toEqual('[["my-counter","hydrate"]]');
  expect(findTagsNamed(html, 'link')).toEqual([]);
});

test('S5-03: comments are markup-ignored, never tags or script bodies', () => {
  const html = [
    '<!-- <script src="/commented.js"></script> -->',
    '<link rel="stylesheet" href="/real.css">',
    '<!-- <link rel="preload" href="/commented.css"> -->',
    '<a href="/real">real</a>',
    '<!-- unterminated <script src="/swallowed.js">',
  ].join('\n');
  expect(findTagsNamed(html, 'link').map((tag) => attributeValue(tag, 'href'))).toEqual([
    '/real.css',
  ]);
  expect(findScriptElements(html)).toEqual([]);
  expect(findElements(html, 'a').map((element) => attributeValue(element, 'href'))).toEqual([
    '/real',
  ]);
  // A comment that continues to EOF swallows the tag-shaped text after it.
  expect(findTags('<!-- <link href="/x.css">')).toEqual([]);
});

test('S5-03: malformed input fails soft', () => {
  // Unterminated quoted value: the tag is not reported (no partial map).
  expect(findTags('<link href="unterminated>')).toEqual([]);
  // Missing script end tag: the script body is not reported.
  expect(findScriptElements('<script>let x = 1;')).toEqual([]);
  // Missing anchor end tag: the element is not reported.
  expect(findElements('<a href="/x">label', 'a')).toEqual([]);
  // Pairing of elements with content.
  const anchors = findElements('<a href="/x">label</a><a href="/y">y</a>', 'a');
  expect(anchors.map((anchor) => [attributeValue(anchor, 'href'), anchor.content])).toEqual([
    ['/x', 'label'],
    ['/y', 'y'],
  ]);
});

test('S5-03: every migrated built-HTML gate reads through the one parser', async () => {
  const consumers = [
    'tools/release/reference-payload.ts',
    'tools/release/consumer-packaged-starter.ts',
    'tools/release/consumer-packaged-ui-app-build-assertions.ts',
    'tools/release/consumer-packaged-unocss-dev-session.ts',
    'tools/repo/check-doc-figures.ts',
    'tools/repo/check-site-links.ts',
  ];
  // A regex literal that extracts links/scripts or an href/src attribute is
  // exactly the second parser this module replaced. Comments are stripped so
  // a historical note cannot trip the scan.
  // No nested quantifier over an ambiguous alternative (CodeQL js/redos): a
  // bracket is an ordinary body character here, which is enough to spot a
  // regex literal that extracts links/attributes.
  const REGEX_LITERAL = /\/(?![/*])(?:\\.|[^/\\\n])+\/[dgimsuvy]*/gu;
  const TAG_EXTRACTION = /<\\?\/?(?:a|audio|img|link|script|source|video)\b/u;
  const ATTRIBUTE_EXTRACTION = /\b(?:href|src)\s*\\?=\s*/u;
  for (const path of consumers) {
    const text = await read(path);
    expect(text.includes('built-html.ts'), path).toBeTruthy();
    // No consumer may carry its own attribute parser or its own link/script
    // extraction regex again.
    expect(/function\s+(?:attr|htmlAttribute|attributeValue)\s*\(/u.test(text), path).toBeFalsy();
    expect(/<\/?(?:link|script)\\b/u.test(text), path).toBeFalsy();
    for (const literal of stripComments(text).matchAll(REGEX_LITERAL)) {
      const body = literal[0];
      expect(TAG_EXTRACTION.test(body), `${path}: local tag-extraction regex ${body}`).toBeFalsy();
      expect(
        ATTRIBUTE_EXTRACTION.test(body),
        `${path}: local attribute-extraction regex ${body}`,
      ).toBeFalsy();
    }
  }
});

test('paired readers ignore markup in scripts, comments and quoted attributes', () => {
  const html = [
    '<script>const fake = "<a>fake</a>";</script>',
    '<a title="<!--">real<!-- </a> --> label</a>',
    '<a>next</a>',
  ].join('');
  expect(findElements(html, 'a').map((tag) => tag.content)).toEqual([
    'real<!-- </a> --> label',
    'next',
  ]);
  expect(findTagsNamed(html, 'a')).toHaveLength(2);
});

test('raw text cannot introduce tags or consume a later real tag as a comment', () => {
  const html =
    '<script>const s = "<!--";</script><style>b::after{content:"<a>"}</style><a>real</a>';
  expect(findTags(html).map((tag) => tag.name)).toEqual(['script', 'style', 'a']);
  expect(findTags('<script>const s = "<a>fake</a>"')).toEqual([]);
});

test('external-only pages reject inline resources and ignore text examples', () => {
  for (const html of [
    '<script type="speculationrules">{}</script>',
    '<script src=" "></script>',
    '<script src="/client.js">unexpected()</ScRiPt >',
    '<style></style>',
    '<b STYLE="">',
    '<button onClick=send()>',
    '<img src=" data:image/png,x">',
    '<img srcset="/small.png 1x, data:image/png,x 2x">',
    '<a href="javascript:run()">',
  ])
    expect(inlineResource(findTags(html)), html).toBeDefined();
  const external = '<script src="/client.js"> \n </script><textarea><b style="x"></textarea>';
  expect(inlineResource(findTags(external))).toBeUndefined();
});
