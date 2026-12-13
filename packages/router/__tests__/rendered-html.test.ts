/**
 * Round-3 hardening for the shared rendered-HTML walk (round2-review R2-1).
 *
 * The walk drives both the island manifest and the document bootstrap
 * decision. It originally recognized only the literal `-->` comment end, so an
 * abruptly closed comment (`<!-->`, `<!--->`, `--!>`) followed by a later
 * `-->` made the walk skip markup that the browser still parses — an iframe
 * with an authored `srcdoc` script could be hidden from the zero-JS decision
 * (fail open). These tests pin every HTML comment-end form, the fail-closed
 * direction for unreadable nested comments, and the unchanged template/raw
 * text handling that the walk also owns.
 *
 * A later round hardens the token regions the plain scan cannot prove (#1825):
 * foreign content (SVG/MathML) raw-text spellings, CDATA sections, and
 * script-data escaped states. The browser parses markup where the scan would
 * skip text, or closes a script later than the first `</script`, so a missed
 * frame would ship zero-JS over authored script with parent access. These
 * tests pin the fail-closed direction for each family plus the corpus-shaped
 * inline SVG that must stay confidently complete.
 *
 * The last round covers the foreign-content integration points: the SVG
 * `title`/`desc`/`foreignObject` elements, the MathML text integration points
 * and an HTML-encoding `annotation-xml` parse their children as HTML. An
 * `iframe` there is a real frame, so it must stay visible to the walk, and an
 * integration-point close the scan cannot follow must keep the bootstrap
 * (§Chromium oracle rows in rendered-html.browser.test.ts).
 */
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createGeneratedApp } from '../src/vite/internal/server-runtime/app.ts';
import {
  scanRenderedTags,
  visitRenderedTags,
  type RenderedTag,
} from '../src/vite/internal/ssg/rendered-html.ts';

const SRCDOC_FRAME = '<iframe srcdoc="<script>mount()</script>"></iframe>';

beforeEach(() => {
  const definitions = new Map<string, unknown>();
  vi.stubGlobal('customElements', {
    define: (name: string, constructor: unknown) => definitions.set(name, constructor),
    get: (name: string) => definitions.get(name),
  });
});

afterEach(() => vi.unstubAllGlobals());

function visit(html: string) {
  const tags: RenderedTag[] = [];
  const complete = visitRenderedTags(html, (tag) => {
    tags.push(tag);
  });
  return { tags, complete };
}

function makeApp() {
  return createGeneratedApp({
    islands: { 'my-counter': '/counter.tsx' },
    clientIslandTags: ['my-counter'],
    layoutPlan: { default: false, layouts: {} },
    locales: [],
    navSections: [],
    headerNav: [],
    defaultLocale: 'en',
    devClientScriptSrc: '/client/islands/client.js',
    pageHandlerPaths: [],
  });
}

test('plain markup still admits later client work and unprovable regions', () => {
  const app = makeApp();
  const body = '<main><h1>Title</h1><p>Hello</p></main>';
  expect(app.clientScriptDescriptors(body)).toEqual([]);
  for (const suffix of ['<script></script>', '<my-counter>', '<SVG>', '<template>', '<title>']) {
    expect(app.clientScriptDescriptors(body + suffix), suffix).toHaveLength(1);
  }
  expect(app.clientScriptDescriptors(body, '<script></script>')).toHaveLength(1);
});

test('tag names start at the opening delimiter and preserve attribute and opening boundaries', () => {
  const html = '<1skip><:skip><A:0._-><b title=">" TITLE=ignored><i>';
  const seen: Array<[string, number, string | undefined]> = [];
  expect(
    visitRenderedTags(html, ({ name, attributes }, end) => {
      seen.push([name, end, attributes.get('title')]);
    }),
  ).toBe(true);
  expect(seen).toEqual([
    ['a:0._-', html.indexOf('<b'), undefined],
    ['b', html.indexOf('<i>'), '>'],
    ['i', html.length, undefined],
  ]);
});

test('tag offsets survive non-ASCII content and nested shadow and SVG boundaries', () => {
  const html =
    '🌐<é><template shadowrootmode="open"><SVG><foreignObject><IMG alt="中">' +
    '</foreignObject></SVG></template><X-Next></X-Next>';
  const seen: Array<[string, boolean, number]> = [];
  expect(
    visitRenderedTags(html, ({ name, inOpenShadow }, end) => {
      seen.push([name, inOpenShadow, end]);
    }),
  ).toBe(true);
  expect(seen).toEqual([
    ['template', false, html.indexOf('<SVG>')],
    ['svg', true, html.indexOf('<foreignObject>')],
    ['foreignobject', true, html.indexOf('<IMG')],
    ['img', true, html.indexOf('</foreignObject>')],
    ['x-next', false, html.indexOf('</X-Next>')],
  ]);
  expect(visit(html + '<div title="unfinished').complete).toBe(false);
});

test('normal comments still hide their content from the walk', () => {
  const { tags, complete } = visit('<!-- <my-counter></my-counter> --><p>Copy</p>');
  expect(complete).toBe(true);
  expect(tags.map((tag) => tag.name)).toEqual(['p']);
});

test('every abrupt comment end exposes the markup after it', () => {
  const app = makeApp();
  // Each form is followed by a later `-->`; the old walker skipped straight to
  // that close, never seeing the frame.
  for (const form of ['<!-->', '<!--->', '<!-- note --!>']) {
    const html = `${form}${SRCDOC_FRAME}<!-- trailing -->`;
    const { tags, complete } = visit(html);
    expect(complete, form).toBe(true);
    const frame = tags.find((tag) => tag.name === 'iframe');
    expect(frame, form).toBeDefined();
    expect(frame?.attributes.get('srcdoc'), form).toBe('<script>mount()</script>');
    // End-to-end: the visible frame keeps the client bootstrap instead of
    // letting the document ship zero-JS while the browser runs the srcdoc
    // script with parent access.
    expect(app.clientScriptDescriptors(html), form).toHaveLength(1);
  }
});

test('declarative shadow-root nesting is unchanged across comment forms', () => {
  const html = [
    '<static-shell>',
    '<template shadowrootmode="open">',
    '<!-- <span id="hidden">Copy</span> -->',
    '<!--><span id="target">Copy</span>',
    '</template>',
    '</static-shell>',
  ].join('');
  const { tags, complete } = visit(html);
  expect(complete).toBe(true);
  expect(tags.map((tag) => tag.name)).toEqual(['static-shell', 'template', 'span']);
  expect(tags[2]?.attributes.get('id')).toBe('target');
  expect(tags[2]?.inOpenShadow).toBe(true);
});

test('raw-text content is still skipped instead of parsed as markup', () => {
  const html = [
    '<script>const frame = "<iframe srcdoc=\'<script>mount()</script>\'></iframe>";</script>',
    '<textarea><iframe srcdoc="<script>mount()</script>"></iframe></textarea>',
    '<style>/* <iframe srcdoc="<script>mount()</script>"> */</style>',
    '<title><iframe srcdoc="<script>mount()</script>"></iframe></title>',
    '<p>Copy</p>',
  ].join('');
  const { tags, complete } = visit(html);
  expect(complete).toBe(true);
  expect(tags.map((tag) => tag.name)).toEqual(['script', 'textarea', 'style', 'title', 'p']);
});

test('unreadable comments fail closed instead of claiming completeness', () => {
  expect(visit('<p>Copy</p><!-- unterminated').complete).toBe(false);

  // A nested opener before the close reaches tokenizer states where a plain
  // search can disagree with the browser, so the walk stops and the caller
  // keeps the client.
  const nested = visit(`<!-- nested <!-- -->${SRCDOC_FRAME}`);
  expect(nested.complete).toBe(false);
  expect(nested.tags).toEqual([]);
});

test('foreign-content raw-text spellings fail closed instead of hiding authored frames', () => {
  const app = makeApp();
  for (const html of [
    // Issue #1825: in SVG/MathML these spellings are ordinary foreign elements
    // whose children the browser parses as markup, so the walk may not skip the
    // region as raw text. The literal issue payload and its frame-carrying
    // variants must keep the bootstrap instead of claiming zero-JS.
    `<svg><style><p>${SRCDOC_FRAME}</p></style></svg>`,
    '<svg><style><p><iframe src="/same-origin"></iframe></p></style></svg>',
    `<svg><title><p>${SRCDOC_FRAME}</p></title></svg>`,
    `<svg><desc><p>${SRCDOC_FRAME}</p></desc></svg>`,
    `<math><style><p>${SRCDOC_FRAME}</p></style></math>`,
    // A nested `math` inside `svg` keeps the SVG namespace, so its `mtext` is
    // not a MathML text integration point and its children are foreign markup.
    `<svg><math><mtext><style><p>${SRCDOC_FRAME}</p></style></mtext></math></svg>`,
  ]) {
    expect(visit(html).complete, html).toBe(false);
    expect(app.clientScriptDescriptors(html), html).toHaveLength(1);
  }
});

test('HTML integration point children are scanned as HTML and a real frame is visited', () => {
  const app = makeApp();
  // The SVG HTML integration points, the MathML text integration points and an
  // HTML-encoding `annotation-xml` parse their children as HTML: an `iframe`
  // written there is a real same-origin frame, so the walk must not hide it.
  for (const html of [
    `<svg><foreignObject>${SRCDOC_FRAME}</foreignObject></svg>`,
    `<svg><desc>${SRCDOC_FRAME}</desc></svg>`,
    `<svg><title>${SRCDOC_FRAME}</title></svg>`,
    `<math><mtext>${SRCDOC_FRAME}</mtext></math>`,
    `<math><annotation-xml encoding="text/html">${SRCDOC_FRAME}</annotation-xml></math>`,
    `<math><annotation-xml encoding="APPLICATION/XHTML+XML">${SRCDOC_FRAME}</annotation-xml></math>`,
  ]) {
    const { complete, tags } = visit(html);
    expect(complete, html).toBe(true);
    expect(
      tags.some((tag) => tag.name === 'iframe'),
      html,
    ).toBe(true);
    expect(app.clientScriptDescriptors(html), html).toHaveLength(1);
  }
});

test('integration point markup the scan cannot follow fails closed', () => {
  const app = makeApp();
  for (const html of [
    // An HTML child of the integration point can still be open when `</svg>`
    // arrives, so the browser ignores that end tag and processes it with the
    // HTML rules while later markup parses as foreign again. The walk cannot
    // prove the namespace, so it must keep the bootstrap rather than claim
    // zero-JS over the frame the browser parses (real Chromium row in the
    // browser suite).
    `<svg><desc><p></svg></p></desc><style><p>${SRCDOC_FRAME}</p></style></svg>`,
    `<svg><foreignObject><p></svg></p></foreignObject><style><p>${SRCDOC_FRAME}</p></style></svg>`,
    `<math><mtext><p></math></p></mtext><style><p>${SRCDOC_FRAME}</p></style></math>`,
    `<math><annotation-xml encoding="text/html"><p></math></p></annotation-xml><style><p>${SRCDOC_FRAME}</p></style></math>`,
    // Even without a second foreign region the close is unprovable: the `<p>`
    // can still be open when `</desc>` arrives.
    `<svg><desc><p>Copy</p></desc><p>Copy</p></svg>`,
    // A character reference in the deciding `encoding` value can decode to
    // `text/html`, so the integration point cannot be ruled out.
    `<math><annotation-xml encoding="text&#47;html">${SRCDOC_FRAME}</annotation-xml></math>`,
    // An `svg` start tag inside a MathML `annotation-xml` is the one parser
    // case that gives a foreign root a namespace other than its parent's. The
    // scan cannot tell whether the parent is that annotation-xml, so the SVG
    // integration points inside are unreadable: a namespace-blind walk hides
    // the frame the browser builds after the ignored `</svg>`/`</math>`.
    `<math><annotation-xml><svg><desc><p></svg></math></p></desc><style><p>${SRCDOC_FRAME}</p></style></math>`,
  ]) {
    expect(visit(html).complete, html).toBe(false);
    expect(app.clientScriptDescriptors(html), html).toHaveLength(1);
  }
});

test('a self-closing integration point is empty and opens no HTML child region', () => {
  const app = makeApp();
  // The self-closing flag is honored on foreign elements, so `<title/>` and
  // friends take no children: later markup is still foreign and the walk keeps
  // scanning instead of skipping to a later integration point close.
  for (const html of [
    '<svg><title/></svg><p>Copy</p>',
    '<svg><desc/></svg><p>Copy</p>',
    '<svg><foreignObject/></svg><p>Copy</p>',
    '<math><mi/></math><p>Copy</p>',
  ]) {
    expect(visit(html).complete, html).toBe(true);
    expect(app.clientScriptDescriptors(html), html).toEqual([]);
  }
});

test('CDATA sections are unreadable from the scan and fail closed', () => {
  const app = makeApp();
  for (const html of [
    // Issue #1825 exact payload (the comment remnant is unreadable too) and the
    // open variant where the CDATA body spells a raw-text tag.
    `<svg><![CDATA[ a > <!-- b ]]></svg>${SRCDOC_FRAME}`,
    `<svg><![CDATA[ a > <style> ]]></svg>${SRCDOC_FRAME}`,
    // In HTML content the same `<!` bytes are a bogus comment ending at the
    // first `>`, so the frame after it is real; the scan cannot prove which
    // reading applies without tracking the adjusted current node.
    `<svg><p><![CDATA[ a > ${SRCDOC_FRAME} ]]></svg>`,
    `<![CDATA[ a > ${SRCDOC_FRAME} ]]>`,
  ]) {
    expect(visit(html).complete, html).toBe(false);
    expect(app.clientScriptDescriptors(html), html).toHaveLength(1);
  }
});

test('script-data escaped states fail closed instead of hiding authored frames', () => {
  const app = makeApp();
  for (const html of [
    // Issue #1825 exact payload: `<!--` enters the script-data escaped states.
    `<script type="application/json"><!--<script></script><!-- x </script>${SRCDOC_FRAME}`,
    // The open variant: the browser closes the double-escaped script after the
    // first `</script`, so the frame written between them is real.
    `<script type="application/json"><!--<script></script><style>--></script>${SRCDOC_FRAME}`,
  ]) {
    expect(visit(html).complete, html).toBe(false);
    expect(app.clientScriptDescriptors(html), html).toHaveLength(1);
  }
  // `<!--` is the only script-data escape; a comparison with `<` stays readable
  // and keeps the walk going.
  const comparison = visit('<script>if (a < b) mount()</script>');
  expect(comparison.complete).toBe(true);
  expect(comparison.tags.map((tag) => tag.name)).toEqual(['script']);
});

test('raw-text end tags are parsed as tags, not cut at the first quoted >', () => {
  const app = makeApp();
  // An end tag carries attributes, so the `>` inside `a=">"` does not end it.
  // Cutting there would resume inside the tag, treat `b="<style>"` as a new
  // raw-text start, and let a later `</style>` hide the frame.
  const html = `<style>x</style a=">" b="<style>">${SRCDOC_FRAME}</style><p>Copy</p>`;
  const { complete, tags } = visit(html);
  expect(complete).toBe(true);
  expect(tags.map((tag) => tag.name)).toEqual(['style', 'iframe', 'p']);
  expect(app.clientScriptDescriptors(html)).toHaveLength(1);
});

test('a foreign root closes only on its own end tag', () => {
  const app = makeApp();
  // A stray `</svg>`/`</math>` is ignored while the other namespace is open, so
  // the raw-text spelling after it is still foreign markup.
  for (const html of [
    `<math></svg><style><p>${SRCDOC_FRAME}</p></style></math>`,
    `<svg></math><style><p>${SRCDOC_FRAME}</p></style></svg>`,
  ]) {
    expect(visit(html).complete, html).toBe(false);
    expect(app.clientScriptDescriptors(html), html).toHaveLength(1);
  }
});

test('corpus-shaped inline SVG and MathML stay confidently complete and zero-JS', () => {
  const app = makeApp();
  for (const html of [
    // The built Site brand logo and its plain SVG/P MathML siblings: static
    // foreign content with no integration point or frame must keep the zero-JS
    // decision (the site corpus is the release payload gate for this walk).
    '<svg class="h-8 w-8" viewBox="0 0 32 32"><path d="M0 0"/></svg><p>Copy</p>',
    '<svg viewBox="0 0 32 32"><rect x="1" y="1" width="8" height="8"/><path d="M0 0"/></svg><p>Copy</p>',
    '<svg><title>Logo</title><path d="M0 0"/></svg><p>Copy</p>',
    '<svg><style>.logo{fill:red}</style><path d="M0 0"/></svg><p>Copy</p>',
    '<math><mi>x</mi><mo>+</mo><mn>1</mn></math><p>Copy</p>',
  ]) {
    expect(visit(html).complete, html).toBe(true);
    expect(app.clientScriptDescriptors(html), html).toEqual([]);
  }
  // An unclosed foreign root leaves the namespace of later markup unprovable.
  expect(visit('<svg><path d="M0 0"/>').complete).toBe(false);
});

test('a self-closing foreign root is empty and does not unbalance the walk', () => {
  const app = makeApp();
  // Chromium honors the self-closing flag on foreign elements, so markup after
  // `<svg/>`/`<math/>` is HTML again. Treating the root as unclosed failed the
  // walk closed and cost a legitimate static page its zero-JS guarantee.
  for (const html of [
    '<p>Copy</p><svg/>',
    '<svg viewBox="0 0 1 1" />',
    '<math/>',
    '<svg a/>',
    '<svg a="b"/><p>Copy</p>',
    '<template><svg/></template><p>Copy</p>',
  ]) {
    expect(visit(html).complete, html).toBe(true);
    expect(app.clientScriptDescriptors(html), html).toEqual([]);
  }
  // The `/` is not the self-closing flag when it ends an unquoted value or is
  // followed by whitespace: Chromium keeps later markup in the SVG namespace,
  // so the walk keeps failing closed on the still-open root.
  for (const html of ['<svg href=x/>', '<svg / >', '<svg a/ >']) {
    expect(visit(html).complete, html).toBe(false);
    expect(app.clientScriptDescriptors(html), html).toHaveLength(1);
  }
});

test('HTML-only parser states are not applied inside foreign content', () => {
  const app = makeApp();
  // `<plaintext>` is an HTML parser state: in SVG/MathML it is an ordinary
  // foreign element, so the walk keeps scanning and sees the `<p>` breakout
  // frame instead of stopping at the element.
  for (const html of [
    `<svg><plaintext><p>${SRCDOC_FRAME}</p></plaintext></svg>`,
    `<math><plaintext><p>${SRCDOC_FRAME}</p></math>`,
  ]) {
    expect(visit(html).complete, html).toBe(true);
    expect(app.clientScriptDescriptors(html), html).toHaveLength(1);
  }
  // A foreign `<template>` has no inert contents, so the HTML template
  // bookkeeping does not apply and its markup is readable: fail closed instead
  // of hiding a breakout frame.
  for (const html of [
    `<svg><template><p>${SRCDOC_FRAME}</p></template></svg>`,
    `<math><template><p>${SRCDOC_FRAME}</p></template></math>`,
  ]) {
    expect(visit(html).complete, html).toBe(false);
    expect(app.clientScriptDescriptors(html), html).toHaveLength(1);
  }
});

test('a bare tag needs no attribute map and retains its shadow and opening boundary', () => {
  const html = '<template shadowrootmode=open><X-9:Z._><B id="t"></B></X-9:Z._></template>';
  const seen: Array<[string, boolean, string | undefined, number]> = [];
  expect(
    scanRenderedTags(html, (name, attributes, inShadow, end) => {
      if (name === 'template') return;
      seen.push([name, inShadow, attributes?.get('id'), end]);
      if (name === 'x-9:z._') expect(attributes).toBeUndefined();
    }),
  ).toBe(true);
  expect(seen).toEqual([
    ['x-9:z._', true, undefined, html.indexOf('<B')],
    ['b', true, 't', html.indexOf('</B>')],
  ]);
});

test('bare tags keep separate attributes and only complete end tags can be skipped', () => {
  const { tags, complete } = visit('<p></p><b></b data-note=">"><i></i');
  expect(complete).toBe(false);
  expect(tags.map((tag) => tag.name)).toEqual(['p', 'b', 'i']);
  expect(tags[0]!.attributes).not.toBe(tags[1]!.attributes);
});
