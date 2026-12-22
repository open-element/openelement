/** Bare-palette gate semantics: role table precedence, allowlist, parse, and
 * the linked authored layer (A5: the www/assets/site-chrome.css manifest and
 * every partial under www/assets/site-chrome/ are scan targets). */
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import {
  BARE_PALETTE_ALLOWLIST,
  BARE_PALETTE_SEGMENTS,
  DOCUMENT_STYLE_SHEET,
  LINKED_STYLE_SHEET_DIR,
  LINKED_STYLE_SHEET_ENTRY,
  LINKED_STYLE_SHEETS,
  collectAppScanTargets,
  findAuthoredSheetFailures,
  findBarePaletteFailures,
  findBreakpointFailures,
  findLinkedStyleSheetFailures,
  findSiteThemeTokenFailures,
  findThemeTokenFailures,
  loadRoleColorTokens,
} from './check-site-theme-tokens.ts';

const ROLES = new Set(['muted-foreground', 'primary', 'chart-1', 'border']);
const SHEET = '/repo/www/app/site-ui/prose-styles.ts';
const CHROME_SHEET = fileURLToPath(new URL('../../www/assets/site-chrome.css', import.meta.url));
const CHROME_PARTIALS_DIR = fileURLToPath(new URL('../../www/assets/site-chrome', import.meta.url));
const APP_ROOT = fileURLToPath(new URL('../../www/app/', import.meta.url));

function flagTexts(lines: string[], file: string = SHEET): string[] {
  return findBarePaletteFailures(file, lines, ROLES).map((failure) => failure.text);
}

test('bare palette refs are flagged with role guidance', () => {
  const failures = findBarePaletteFailures(SHEET, ['  color: var(--color-zinc-200);'], ROLES);
  expect(failures).toHaveLength(1);
  expect(failures[0].rule).toEqual('bare-palette-token');
  expect(failures[0].line).toEqual(1);
  expect(failures[0].text).toContain('var(--color-zinc-200)');
  expect(failures[0].text).toContain('packages/ui/src/theme.css');
  // Numeric shades of any default hue, and the shade-less pair, all trip.
  expect(flagTexts(['border: 1px solid var(--color-red-700);'])[0]).toBeDefined();
  expect(flagTexts(['background: var(--color-white);'])[0]).toBeDefined();
  expect(
    flagTexts(['color-mix(in srgb, var(--color-zinc-950) 44%, transparent);'])[0],
  ).toBeDefined();
});

test('role tokens pass; unknown names and per-line dupes do not double-report', () => {
  expect(
    findBarePaletteFailures(
      SHEET,
      ['color: var(--color-muted-foreground); border-color: var(--color-muted-foreground);'],
      ROLES,
    ),
  ).toHaveLength(0);
  // Unknown non-palette names are outside this rule (no false positives on
  // names the palette grammar cannot produce).
  expect(flagTexts(['color: var(--color-brand-fancy);'])).toHaveLength(0);
  // Same token twice on one line: one failure, not two.
  expect(
    findBarePaletteFailures(
      SHEET,
      ['color: var(--color-zinc-200); background: var(--color-zinc-200);'],
      ROLES,
    ),
  ).toHaveLength(1);
});

test('the allowlist is empty: every scanned sheet is role-token clean', () => {
  // The retired open-search scrim entry left with its sheet: the scrim rule
  // moved into the linked www/assets/site-chrome/01-shell.css partial, which
  // the scan reads (LINKED_STYLE_SHEETS). An empty allowlist means every
  // bare-palette flag the scan raises is a real regression.
  expect(Object.keys(BARE_PALETTE_ALLOWLIST)).toEqual([]);
  expect(
    flagTexts(['background: var(--color-zinc-950);'], '/x/islands/any-sheet.tsx')[0],
  ).toContain('BARE_PALETTE_ALLOWLIST');
});

test('role names come from theme.css, not a checker copy', async () => {
  const roles = await loadRoleColorTokens();
  expect(roles.has('muted-foreground')).toEqual(true);
  expect(roles.has('chart-1')).toEqual(true);
  // A palette scale value must never register as a role: the table cites
  // scales only through var() citations, which the line-start parse skips.
  expect([...roles].some((role) => /-(?:50|[1-9]00|950)$/.test(role))).toEqual(false);
});

test('allowlist entries stay live: token still referenced by its sheet', async () => {
  // Sheet files live under one of the gate's own segments (the checker's
  // segment list is the single location fact; #1553 moved the open-search
  // sheet into its island module).
  const appRoot = fileURLToPath(new URL('../../www/app/', import.meta.url));
  for (const key of Object.keys(BARE_PALETTE_ALLOWLIST)) {
    const [sheet, token] = key.split(':');
    const candidates = BARE_PALETTE_SEGMENTS.map((segment) => `${appRoot}${segment}${sheet}`);
    const texts = await Promise.all(
      candidates.map((path) => readFile(path, 'utf8').catch(() => null)),
    );
    const text = texts.find((candidate) => candidate !== null);
    expect(text, `${key} — no candidate sheet found under ${candidates.join(', ')}`).toBeDefined();
    expect(text!.includes(`var(${token})`), key).toEqual(true);
  }
});

// ─── A5: the linked authored layer is inside the gate ─────────────────────
// #1569 moved the shell/pseudo-element rules out of the scanned CSS-in-TS set
// into www/assets/site-chrome.css (a plain .css file, delivered through the
// `tailwind.theme` source list). A plain `.css` file is not CSS-in-TS, so the
// www/app walk never read it: the sheet carried 9 bare-palette refs while the
// gate reported green. The layer is now an `@import` manifest plus ordered
// partials under www/assets/site-chrome/; these tests pin the two halves of
// the fix: every partial is a scan target, and all of them are clean under
// every rule the gate applies to them.

test('the linked authored layer is a scan target, not a silent gap', async () => {
  expect(LINKED_STYLE_SHEETS).toContain(CHROME_SHEET);
  expect(LINKED_STYLE_SHEETS.every((sheet) => sheet.endsWith('.css'))).toEqual(true);
  expect(LINKED_STYLE_SHEET_ENTRY).toEqual(CHROME_SHEET);
  expect(LINKED_STYLE_SHEET_DIR).toEqual(CHROME_PARTIALS_DIR);
  // The entry is an @import manifest: every partial source sheet under
  // www/assets/site-chrome/ is scanned, discovered from the directory rather
  // than a hand-kept list so a new partial cannot silently escape the gate.
  const partials = (await readdir(CHROME_PARTIALS_DIR))
    .filter((name) => name.endsWith('.css'))
    .sort();
  expect(partials.length).toBeGreaterThan(1);
  expect(LINKED_STYLE_SHEETS).toEqual([
    CHROME_SHEET,
    ...partials.map((name) => join(CHROME_PARTIALS_DIR, name)),
  ]);
  // The manifest imports every partial, in the same order the gate scans them:
  // an orphaned partial or a missing import is a hidden gap, not just dead CSS.
  const manifest = await readFile(CHROME_SHEET, 'utf8');
  const imported = [...manifest.matchAll(/@import\s+['"]\.\/site-chrome\/([^'"]+)['"]\s*;/g)].map(
    (match) => match[1],
  );
  expect(imported).toEqual(partials);
});

test('authored .css sheets under www/app are scan targets with the palette rule', async () => {
  // www/app holds no authored .css sheet any more (open-article-view.css was the
  // last one; its single `:host` box rule moved into the linked document sheet
  // on 2026-11-20, because a server FUNCTION page's nested host never runs the
  // class serializer's style walk). The ADMISSION rule is still load-bearing —
  // the next `.css` a page owns must be a palette-gated scan target rather than
  // a silent gap — so it is pinned against a scratch root instead of a live file.
  const scratch = await mkdtemp(join(tmpdir(), 'oe-app-sheet-scan-'));
  try {
    await mkdir(join(scratch, 'site-ui'), { recursive: true });
    await writeFile(join(scratch, 'site-ui', 'owned.css'), ':host { display: block; }\n');
    const scratchTargets = await collectAppScanTargets(scratch);
    const scratchSheets = scratchTargets.filter((target) => target.path.endsWith('.css'));
    expect(scratchSheets.map((sheet) => sheet.path)).toEqual([
      join(scratch, 'site-ui', 'owned.css'),
    ]);
    expect(scratchSheets.every((sheet) => sheet.palette)).toEqual(true);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
  const targets = await collectAppScanTargets(APP_ROOT);
  const sheets = targets.filter((target) => target.path.endsWith('.css'));
  expect(sheets.map((sheet) => sheet.path)).toEqual([]);
  // The CSS-in-TS surface keeps its segment-scoped palette rule ...
  expect(targets.find((target) => target.path.endsWith('/site-ui/head.ts'))?.palette).toEqual(true);
  // ... and the generated data dir is not a source.
  expect(targets.some((target) => target.path.includes('_generated-'))).toEqual(false);
  expect(targets.length).toBeGreaterThan(sheets.length);
});

test('every linked sheet (manifest + partials) passes every rule the gate applies', async () => {
  const roles = await loadRoleColorTokens();
  for (const sheet of LINKED_STYLE_SHEETS) {
    const lines = (await readFile(sheet, 'utf8')).split('\n');
    expect(
      {
        theme: findThemeTokenFailures(sheet, lines),
        breakpoint: findBreakpointFailures(sheet, lines),
        palette: findBarePaletteFailures(sheet, lines, roles),
      },
      sheet,
    ).toEqual({ theme: [], breakpoint: [], palette: [] });
    expect(findAuthoredSheetFailures(sheet, lines, roles), sheet).toEqual([]);
  }
});

test('the whole gate surface (sources + authored sheets) is clean', async () => {
  expect(await findSiteThemeTokenFailures()).toEqual([]);
});

test('a prohibited declaration in the linked sheet is rejected deterministically', () => {
  // The rejected case, run through the same rules the scan applies to a sheet:
  // a bare palette value and a hex literal both fail, at their line.
  const badPalette = [
    'open-search .overlay {',
    '  background: color-mix(in srgb, var(--color-zinc-200) 44%, transparent);',
    '}',
  ];
  const roles = new Set(['primary']);
  expect(
    findAuthoredSheetFailures(CHROME_SHEET, badPalette, roles).map((failure) => failure.rule),
  ).toEqual(['bare-palette-token']);
  const paletteFailures = findBarePaletteFailures(CHROME_SHEET, badPalette, roles);
  expect(paletteFailures).toHaveLength(1);
  expect(paletteFailures[0].line).toEqual(2);
  expect(paletteFailures[0].file).toEqual(CHROME_SHEET);
  const hexFailures = findAuthoredSheetFailures(CHROME_SHEET, ['  color: #7c3aed;'], roles);
  expect(hexFailures).toHaveLength(1);
  expect(hexFailures[0].rule).toEqual('hex-literal');
  // There is no per-sheet exemption for the authored sheets: the allowlist is
  // keyed by sheet name and stays empty, so the only way to keep a
  // theme-invariant ink is the alias layer asserted below.
  expect(Object.keys(BARE_PALETTE_ALLOWLIST)).toEqual([]);
});

test('a prohibited declaration in any linked partial is rejected by the scan loop', async () => {
  // Feed a scratch partial through the gate's own linked-sheet loop: the
  // partial is scanned exactly like a real 0N-*.css file, so a violation in
  // any imported partial cannot pass because only the manifest was read.
  const scratch = await mkdtemp(join(tmpdir(), 'oe-linked-partial-scan-'));
  try {
    const partial = join(scratch, '06-reference.css');
    await writeFile(
      partial,
      [
        'open-search .overlay {',
        '  background: color-mix(in srgb, var(--color-zinc-200) 44%, transparent);',
        '  color: #7c3aed;',
        '}',
        '@media (max-width: 999px) {',
        '  .partial { display: none; }',
        '}',
        '',
      ].join('\n'),
    );
    const failures = await findLinkedStyleSheetFailures([partial]);
    expect(failures.map(({ file, line, rule }) => ({ file, line, rule }))).toEqual([
      { file: partial, line: 3, rule: 'hex-literal' },
      { file: partial, line: 5, rule: 'breakpoint-tier' },
      { file: partial, line: 2, rule: 'bare-palette-token' },
    ]);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

test('the linked layer’s theme-invariant ink is an alias in site-css.css', async () => {
  // www/site-css.css is the site's sanctioned token-definition layer (the
  // gate's own doctrine names it): the palette citation lives there, the
  // consumer partial names the alias. A rename on either side must fail here.
  // --grid-ink was the second alias; it retired when the violet page-hook
  // grid overlays were removed for the flat site canvas (2026-11-26 unify).
  expect(await readFile(DOCUMENT_STYLE_SHEET, 'utf8')).toContain('--scrim-ink:');
  const sheets = await Promise.all(LINKED_STYLE_SHEETS.map((sheet) => readFile(sheet, 'utf8')));
  const layer = sheets.join('\n');
  expect(layer).toContain('var(--scrim-ink)');
  // No bare palette citation may re-enter any linked partial.
  expect(layer).not.toMatch(/var\(--color-(?:zinc|violet)-\d+\)/);
});
