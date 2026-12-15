/**
 * route-scanner: missing-tagName note suppression and dedupe.
 *
 * - definePage-style routes never export tagName; the scanner must stay
 *   silent for them (pristine starter builds must be warning-free).
 * - Plain page routes without tagName get one advisory note per file per
 *   process, even when scanRoutes() runs again with a different routesDir
 *   spelling (relative vs absolute). The note is the route scan's Tier-2
 *   collector record (severity 'info'), surfaced by the build pass through
 *   the build-diagnostics envelope channel — not a bare debug line.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import process from 'node:process';
import { expect, onTestFinished, test } from 'vitest';
import { join, relative } from 'node:path';
import { scanRoutes, takeRouteScanDiagnostics } from '../src/vite/internal/ssg/index.ts';

async function writeRoute(file: string, source: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'oe-scan-tagname-'));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  const routesDir = join(dir, 'routes');
  await mkdir(routesDir);
  await writeFile(join(routesDir, file), source);
  return routesDir;
}

function missingTagNotes() {
  return takeRouteScanDiagnostics().filter(
    (diagnostic) => diagnostic.code === 'OE_SCAN_ROUTE_TAG_NAME_MISSING',
  );
}

/** Capture only the migration notes emitted by this scan. */
async function registrationNotes(fn: () => Promise<void>): Promise<string[]> {
  const messages: string[] = [];
  const original = console.info;
  console.info = (msg?: unknown, ...args: unknown[]) => {
    messages.push([msg, ...args].map(String).join(' '));
  };
  try {
    await fn();
  } finally {
    console.info = original;
  }
  return messages.filter((message) => message.includes('ignored for registration'));
}

test('scanRoutes fails the build when a content element tag collides with the fallback tag (#971)', async () => {
  // The #960 residual corner: contact.tsx → fallback 'contact-page'; a
  // same-tag self-registered content element would shadow the page class.
  const routesDir = await writeRoute(
    'contact.tsx',
    `import { defineElement, definePage } from '@openelement/router';
export const tagName = 'contact-page';
defineElement(tagName, { render() { return <main>view</main>; } });
export default definePage({
  render() { return <contact-page />; },
});
`,
  );

  const err = await scanRoutes(routesDir).then(
    () => undefined,
    (e: unknown) => e as Error,
  );
  expect(err?.message.includes('contact-page')).toEqual(true);
  expect(err?.message ?? '').toContain('shadow the page class');
  expect(err?.message ?? '').toContain('Rename the content element');
});

test('scanRoutes stays silent for definePage routes without tagName', async () => {
  // Mirrors the create-template contact.tsx: definePage, no tagName export.
  const routesDir = await writeRoute(
    'contact.tsx',
    `import { definePage } from '@openelement/router';
export default definePage({
  render() {
    return <main>contact</main>;
  },
});
`,
  );

  await scanRoutes(routesDir);
  const entries = missingTagNotes();
  expect(entries, 'definePage routes must not trigger the note').toEqual([]);
});

test('scanRoutes stays silent for .mdx routes without tagName', async () => {
  // #954: .mdx pages are routes; the entry wraps their function component
  // itself, so a missing tagName is by design — no note.
  const routesDir = await writeRoute('post.mdx', '# Hello\n');

  await scanRoutes(routesDir);
  const notes = missingTagNotes();
  expect(notes, '.mdx routes must not trigger the note').toEqual([]);
});

test('scanRoutes notes a plain route without tagName once across path spellings', async () => {
  // A plain function route: no definePage, no tagName.
  const routesDir = await writeRoute(
    'plain.tsx',
    `export default function Plain() {
  return <main>plain</main>;
}
`,
  );

  const relRoutesDir = relative(process.cwd(), routesDir);
  await scanRoutes(routesDir); // absolute spelling
  await scanRoutes(relRoutesDir); // relative spelling — same files
  const notes = missingTagNotes();
  expect(notes.length, 'same file must be noted exactly once').toEqual(1);
  expect(notes[0].severity, 'the advisory is info-classed, never a warning').toEqual('info');
});

// ─── #960: registration decoupling (definePage flag + ignored-tagName note) ──

test('scanRoutes flags shape-1 definePage routes and stays silent (sanctioned)', async () => {
  // Mirrors the create-template index.tsx: the tagName export names the
  // content element, which the module self-registers AND renders.
  const routesDir = await writeRoute(
    'index.tsx',
    `import { defineElement, definePage } from '@openelement/router';

export const tagName = 'home-page';

defineElement(tagName, {
  render() {
    return <p>content</p>;
  },
});

export default definePage({
  render() {
    return <home-page />;
  },
});
`,
  );

  const notes = await registrationNotes(async () => {
    const entries = await scanRoutes(routesDir);
    expect(entries.length).toEqual(1);
    expect(entries[0].definePage, 'definePage route must carry the flag').toEqual(true);
    expect(entries[0].tagName, 'the export stays readable for content naming').toEqual('home-page');
  });
  expect(notes, 'sanctioned shape-1 modules must not trigger the migration note').toEqual([]);
});

test('scanRoutes treats customElements.define(tagName) as usage (no orphan note)', async () => {
  // The www site and some starters register via the platform primitive
  // instead of defineElement — that is still a use of the export.
  const routesDir = await writeRoute(
    'home.tsx',
    `import { definePage } from '@openelement/router';
export const tagName = 'page-home';
class HomePage extends HTMLElement {}
customElements.define(tagName, HomePage);
export default definePage({ render() { return <page-home />; } });
`,
  );

  const notes = await registrationNotes(async () => {
    await scanRoutes(routesDir);
  });
  expect(notes, 'customElements.define(tagName) must count as usage').toEqual([]);
});

test('scanRoutes notes an orphaned tagName export on a definePage route once', async () => {
  // The export is never used: no defineElement call, no JSX usage.
  const routesDir = await writeRoute(
    'orphan.tsx',
    `import { definePage } from '@openelement/router';

export const tagName = 'orphan-page';

export default definePage({
  render() {
    return <main>orphan</main>;
  },
});
`,
  );

  const relRoutesDir = relative(process.cwd(), routesDir);
  const notes = await registrationNotes(async () => {
    const entries = await scanRoutes(routesDir);
    expect(entries[0].definePage).toEqual(true);
    await scanRoutes(relRoutesDir); // relative spelling — same files
  });
  expect(notes.length, 'orphaned tagName export must be noted exactly once').toEqual(1);
  expect(notes[0].includes("'orphan-page'"), 'note names the orphaned tag').toEqual(true);
});

test('scanRoutes does not flag plain element routes embedding definePage samples', async () => {
  // Mirrors site/app/routes/guide/*.tsx: a plain element route (tagName +
  // defineCustomElement) whose prose embeds a definePage( code sample in a
  // template literal. The sample must NOT flag the route as definePage.
  const routesDir = await writeRoute(
    'guide.tsx',
    "import { defineCustomElement } from '@openelement/element';\n" +
      '\n' +
      'class GuidePage extends HTMLElement {}\n' +
      '\n' +
      "const sample = `import { definePage } from '@openelement/router';\n" +
      'export default definePage({\n' +
      '  render() { return <main>sample</main>; },\n' +
      '});`;\n' +
      "const prose = 'definePage({ error }) is the page-level error renderer';\n" +
      'void sample;\n' +
      'void prose;\n' +
      '\n' +
      "export const tagName = 'guide-sample-page';\n" +
      'defineCustomElement(tagName, GuidePage);\n' +
      'export default GuidePage;\n',
  );

  const notes = await registrationNotes(async () => {
    const entries = await scanRoutes(routesDir);
    expect(entries.length).toEqual(1);
    expect(
      entries[0].definePage,
      'definePage( inside strings must not flag a plain element route',
    ).toEqual(undefined);
    expect(entries[0].tagName).toEqual('guide-sample-page');
  });
  expect(notes, 'plain element routes never get the migration note').toEqual([]);
});

test('scanRoutes leaves plain element routes with tagName unflagged', async () => {
  const routesDir = await writeRoute(
    'plain.tsx',
    `export const tagName = 'plain-page';

export default class PlainPage {
  render() {
    return null;
  }
}
`,
  );

  const entries = await scanRoutes(routesDir);
  expect(entries[0].definePage).toEqual(undefined);
  expect(entries[0].tagName).toEqual('plain-page');
});

test('scanRoutes does not flag a route when definePage( appears only in comments', async () => {
  // A plain element route whose comments merely MENTION definePage( —
  // a migration note like this must not flip the route to the path-derived
  // fallback registration tag (ADR-0128).
  const routesDir = await writeRoute(
    'commented.tsx',
    "import { defineCustomElement } from '@openelement/element';\n" +
      '\n' +
      '// TODO: migrate to definePage({ render() { … } }) eventually.\n' +
      '/* Historical note: this used to be written with definePage(\n' +
      '   before the plain-element shape was adopted. */\n' +
      'class CommentedPage extends HTMLElement {}\n' +
      '\n' +
      "export const tagName = 'commented-sample-page';\n" +
      'defineCustomElement(tagName, CommentedPage);\n' +
      'export default CommentedPage;\n',
  );

  const entries = await scanRoutes(routesDir);
  expect(entries.length).toEqual(1);
  expect(
    entries[0].definePage,
    'definePage( inside comments must not flag a plain element route',
  ).toEqual(undefined);
  expect(entries[0].tagName).toEqual('commented-sample-page');
});

test('scanRoutes masks comments inside template-literal ${…} expressions', async () => {
  // ${…} expressions are scanned as code — and comments inside them are
  // comments: definePage( mentioned there must still be masked.
  const routesDir = await writeRoute(
    'interp.tsx',
    "import { defineCustomElement } from '@openelement/element';\n" +
      '\n' +
      'class InterpPage extends HTMLElement {}\n' +
      '\n' +
      'const label = `docs: ${/* see definePage( for pages */ chapter}`;\n' +
      'void label;\n' +
      '\n' +
      "export const tagName = 'interp-sample-page';\n" +
      'defineCustomElement(tagName, InterpPage);\n' +
      'export default InterpPage;\n',
  );

  const entries = await scanRoutes(routesDir);
  expect(entries.length).toEqual(1);
  expect(
    entries[0].definePage,
    'definePage( inside a comment in a ${…} expression must be masked',
  ).toEqual(undefined);
  expect(entries[0].tagName).toEqual('interp-sample-page');
});
