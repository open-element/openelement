import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';
import { assertThrowsIncludes } from '../../../tests/lib/vitest-asserts.ts';
import {
  buildManifest,
  componentPolicy,
  parseCssParts,
  parseEvents,
  parseSlots,
  parseStatus,
  parseEventsAcrossModuleClosure,
  publishedGeneratedElementSites,
} from './generate-ui-manifest.ts';

test('UI event manifest parses nested detail objects with TypeScript AST', () => {
  const [event] = parseEvents(`
    this.dispatchEvent(new CustomEvent('change', {
      detail: { value: 1, nested: { enabled: true } },
      bubbles: true,
    }));
  `);
  expect(event.name).toEqual('change');
  expect(event.type ?? '').toContain('nested: { enabled: boolean }');
});

test('parseSlots picks up JSX <slot name=...> literals without doc comments', () => {
  const slots = parseSlots(`
    export class OpenCard extends OpenElement {
      render() {
        return (
          <article part='container'>
            <slot name='header'></slot>
            <div part='body'><slot></slot></div>
            <slot name='footer'></slot>
          </article>
        );
      }
    }
  `);
  expect(slots.map((s) => s.name)).toEqual(['', 'header', 'footer']);
  expect(slots[0].description).toEqual('Default slot');
});

test('parseSlots keeps @slot doc descriptions and does not duplicate JSX matches', () => {
  const slots = parseSlots(`
    /**
     * @slot tab - Tab label element (one per panel)
     * @slot panel - Panel shown while its tab is active
     */
    render() {
      return (
        <div>
          <slot name='tab'></slot>
          <slot name='panel'></slot>
        </div>
      );
    }
  `);
  expect(slots.map((s) => s.name)).toEqual(['tab', 'panel']);
  expect(slots[0].description).toEqual('Tab label element (one per panel)');
  expect(slots.some((s) => s.name === '')).toEqual(false);
});

test('parseCssParts picks up JSX part=... literals without doc comments', () => {
  const parts = parseCssParts(`
    render() {
      return (
        <div part='container'>
          <span part='icon'></span>
          <div part='content'><slot></slot></div>
        </div>
      );
    }
  `);
  expect(parts.map((p) => p.name)).toEqual(['container', 'icon', 'content']);
});

test('parseCssParts prefers @csspart doc descriptions over JSX literals', () => {
  const parts = parseCssParts(`
    /**
     * @csspart container - The article wrapper
     */
    render() {
      return <article part='container'><div part='body'></div></article>;
    }
  `);
  expect(parts.map((p) => [p.name, p.description])).toEqual([
    ['container', 'The article wrapper'],
    ['body', "The 'body' part"],
  ]);
});

test('the policy registry fails loud on unknown component tags', () => {
  assertThrowsIncludes(
    () => componentPolicy('open-unknown'),
    Error,
    'No layer/hydrate/ssr/dsd policy',
  );
  expect(componentPolicy('open-button').layer).toEqual('dsd-interactive');
  expect(componentPolicy('open-dialog').layer).toEqual('dsd-interactive');
  expect(componentPolicy('open-dialog').hydrate).toEqual('idle');
  expect(componentPolicy('open-input').hydrate).toEqual('load');
  // SSR/DSD are part of the same published row, not a second table.
  expect(componentPolicy('open-code-block')).toEqual({
    layer: 'dsd-static',
    hydrate: 'idle',
    ssr: true,
    dsd: true,
  });
  // S2-01: stability is NOT restated in the policy table — it is derived from
  // the component's authored `@status` tag.
  expect('status' in componentPolicy('open-button')).toBe(false);
});

/** A module with the authored stability tag the shipped components carry. */
const statusDoc = (status: 'stable' | 'experimental'): string =>
  `/**\n * Component docs.\n *\n * @status ${status}\n */\n`;

test('the authored @status tag is the one stability declaration', () => {
  expect(parseStatus(statusDoc('stable'))).toEqual('stable');
  expect(parseStatus(statusDoc('experimental'))).toEqual('experimental');
  // The exact tag value wins even when it shares a line with the comment
  // delimiters.
  expect(parseStatus('/** @status stable */')).toEqual('stable');
  // Absent / malformed tags derive nothing; the shipped scan fails closed.
  expect(parseStatus('/** docs only */')).toBeUndefined();
  expect(parseStatus('/** @status beta */')).toBeUndefined();
  expect(parseStatus('/** @status */')).toBeUndefined();
  // S2-01: a near-miss must not degrade into the first alternative. These are
  // the spellings the error message and the seam row used to quote; pasting
  // them into a doc comment silently meant `stable` before this pin.
  expect(parseStatus('/**\n * @status stable|experimental\n */')).toBeUndefined();
  expect(parseStatus('/**\n * @status stable-ish\n */')).toBeUndefined();
  expect(parseStatus('/**\n * @status experimental extra\n */')).toBeUndefined();
});

test('published status is the authored @status tag for every shipped component', () => {
  const manifest = buildManifest();
  const published = new Map<string, string | undefined>();
  for (const declaration of manifest.declarations) {
    const source = readFileSync(
      join(import.meta.dirname!, '..', 'src', `${declaration.tagName}.tsx`),
      'utf8',
    );
    // Derivation, not a table copy: the manifest's row must equal the source tag.
    expect(parseStatus(source)).toEqual(declaration.openElement?.status);
    published.set(declaration.tagName, declaration.openElement?.status);
  }
  // The published stability set is pinned: flipping a component's status is a
  // deliberate edit here (owner ruling C1), never a silent sweep.
  expect(published).toEqual(
    new Map([
      ['open-button', 'stable'],
      ['open-input', 'experimental'],
      ['open-theme-toggle', 'stable'],
      ['open-code-block', 'stable'],
      ['open-dialog', 'experimental'],
      ['open-dropdown', 'experimental'],
    ]),
  );
  // S2-01: each component's doc comment carries a human-readable stability
  // tier as well. That prose is a second spelling of the same fact, so it must
  // agree with the derived `@status` row — otherwise a deliberate flip could
  // reintroduce the published-vs-JSDoc contradiction this row removed.
  const PROSE_TIER = /\*\s+(Stable component|Experimental) \(owner ruling C1, #1468\)/u;
  for (const declaration of manifest.declarations) {
    const source = readFileSync(
      join(import.meta.dirname!, '..', 'src', `${declaration.tagName}.tsx`),
      'utf8',
    );
    const prose = PROSE_TIER.exec(source)?.[1];
    expect(prose, `${declaration.tagName}: stability prose tier missing`).toBeDefined();
    expect(
      prose === 'Stable component' ? 'stable' : 'experimental',
      `${declaration.tagName}: doc-comment stability prose disagrees with @status`,
    ).toEqual(declaration.openElement?.status);
  }
});

test('events are read across the component local module closure (S2-02)', () => {
  const root = mkdtempSync(join(tmpdir(), 'ui-events-'));
  try {
    writeFileSync(
      join(root, 'helper.ts'),
      [
        'export function close(host: HTMLElement): void {',
        "  host.dispatchEvent(new CustomEvent('open-closure-close', { bubbles: true }));",
        '}',
        '',
      ].join('\n'),
    );
    const componentSource = [
      "import { close } from './helper.ts';",
      'export function OpenClosure(): unknown {',
      '  return close;',
      '}',
      '',
    ].join('\n');
    writeFileSync(join(root, 'open-closure.tsx'), componentSource);
    const events = parseEventsAcrossModuleClosure(
      join(root, 'open-closure.tsx'),
      componentSource,
      resolve(root),
    );
    // The dispatch is authored ONCE, in the helper, and is still the
    // component's declared event — the component module does not repeat it.
    expect(events.map((event) => event.name)).toEqual(['open-closure-close']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the closure recognizer dedupes one event dispatched from both modules', () => {
  const root = mkdtempSync(join(tmpdir(), 'ui-events-dedupe-'));
  try {
    writeFileSync(
      join(root, 'helper.ts'),
      "export const helper = (host: HTMLElement): void => host.dispatchEvent(new CustomEvent('open-twice'));\n",
    );
    const componentSource = [
      "import { helper } from './helper.ts';",
      'export function OpenTwice(): unknown {',
      '  const host = null as unknown as HTMLElement;',
      "  host.dispatchEvent(new CustomEvent('open-twice'));",
      '  return helper;',
      '}',
      '',
    ].join('\n');
    writeFileSync(join(root, 'open-twice.tsx'), componentSource);
    const events = parseEventsAcrossModuleClosure(
      join(root, 'open-twice.tsx'),
      componentSource,
      resolve(root),
    );
    expect(events.map((event) => event.name)).toEqual(['open-twice']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the closure recognizer treats another component module as a boundary (S2-02)', () => {
  const root = mkdtempSync(join(tmpdir(), 'ui-events-nested-'));
  try {
    writeFileSync(
      join(root, 'child-helper.ts'),
      "export const fire = (host: HTMLElement): void => host.dispatchEvent(new CustomEvent('open-child-event'));\n",
    );
    writeFileSync(
      join(root, 'open-child.tsx'),
      [
        "import { fire } from './child-helper.ts';",
        'export function OpenChild(): unknown {',
        '  return fire;',
        '}',
        '',
      ].join('\n'),
    );
    writeFileSync(
      join(root, 'parent-helper.ts'),
      "export const close = (host: HTMLElement): void => host.dispatchEvent(new CustomEvent('open-parent-close'));\n",
    );
    const componentSource = [
      "import { close } from './parent-helper.ts';",
      "import { OpenChild } from './open-child.tsx';",
      'export function OpenParent(): unknown {',
      '  return [close, OpenChild];',
      '}',
      '',
    ].join('\n');
    writeFileSync(join(root, 'open-parent.tsx'), componentSource);
    const events = parseEventsAcrossModuleClosure(
      join(root, 'open-parent.tsx'),
      componentSource,
      resolve(root),
    );
    // The helper-owned event is the parent's; the nested component's event
    // stays with the child instead of leaking into the importer (S2-02).
    expect(events.map((event) => event.name)).toEqual(['open-parent-close']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the closure recognizer keeps containment at the directory boundary (S2-02)', () => {
  const outer = mkdtempSync(join(tmpdir(), 'ui-events-root-'));
  try {
    const root = join(outer, 'ui', 'src'); // the component root
    const sibling = join(outer, 'ui', 'src-evil'); // same string prefix, OUTSIDE
    const outside = join(outer, 'outside');
    mkdirSync(root, { recursive: true });
    mkdirSync(sibling, { recursive: true });
    mkdirSync(outside, { recursive: true });
    for (const [dir, event] of [
      [sibling, 'open-sibling-event'],
      [outside, 'open-outside-event'],
    ] as const) {
      writeFileSync(
        join(dir, 'helper.ts'),
        `export const fire = (host: HTMLElement): void => host.dispatchEvent(new CustomEvent('${event}'));\n`,
      );
    }
    const componentSource = [
      "import { fire as siblingFire } from '../src-evil/helper.ts';",
      "import { fire as outsideFire } from '../../outside/helper.ts';",
      'export function OpenEscape(): unknown {',
      '  return [siblingFire, outsideFire];',
      '}',
      '',
    ].join('\n');
    writeFileSync(join(root, 'open-escape.tsx'), componentSource);
    const events = parseEventsAcrossModuleClosure(
      join(root, 'open-escape.tsx'),
      componentSource,
      root,
    );
    // `src-evil` shares the `src` string prefix and `outside` is a real parent
    // escape; neither file is part of the component's tree (S2-02).
    expect(events).toEqual([]);
  } finally {
    rmSync(outer, { recursive: true, force: true });
  }
});

test('the dialog close event has ONE authored dispatch site, in its helper (S2-02)', () => {
  const sourceRoot = join(import.meta.dirname!, '..', 'src');
  const component = readFileSync(join(sourceRoot, 'open-dialog.tsx'), 'utf8');
  const helper = readFileSync(join(sourceRoot, 'dialog-machine.ts'), 'utf8');
  // The event is no longer duplicated into the component to satisfy a
  // module-local text recognizer; the shared machine owns the dispatch.
  expect(component).not.toContain('dispatchEvent');
  expect(component).not.toContain("'open-dialog-close'");
  expect(helper).toContain("new CustomEvent('open-dialog-close'");
  // ...and the manifest still declares the event, through the closure read.
  const dialog = buildManifest().declarations.find(
    (declaration) => declaration.tagName === 'open-dialog',
  );
  expect(dialog?.events?.map((event) => event.name)).toEqual(['open-dialog-close']);
});

test('the live tag source is the published exports map, not a path rule', () => {
  const sites = publishedGeneratedElementSites();
  // `./open-<name>` -> `./src/open-<name>.tsx` is the only admitted shape.
  expect(sites.get('open-theme-toggle.tsx')).toEqual('open-theme-toggle');
  expect(sites.get('open-button.tsx')).toEqual('open-button');
  // Non-component exports and non-matching targets carry no tag.
  expect(sites.get('theme-contract.ts')).toBeUndefined();
  expect(sites.get('instance-state.ts')).toBeUndefined();
  expect(sites.get('open-not-exported.tsx')).toBeUndefined();
});

/**
 * The published tag set: the public API surface of @openelement/ui. Renaming
 * or removing a component is a breaking change, so it must edit this constant
 * deliberately. Regenerating the manifest cannot absorb such a change
 * silently, because the assertion below pins exactly these tags.
 */
const PUBLISHED_TAGS = [
  'open-button',
  'open-input',
  'open-theme-toggle',
  'open-code-block',
  'open-dialog',
  'open-dropdown',
] as const;

/**
 * Tag names as declared in the component sources, read as TEXT rather than
 * through the generator's AST reader. The generator walks the source tree
 * recursively, so this reader must too; a nested component counts. Two
 * independent readers over one fact guard the manifest: it can only stay
 * correct while both agree, so a new component cannot land in the tree and be
 * absent from the manifest, and a renamed tag cannot pass with a stale one.
 */
function tagsDeclaredInSource(): string[] {
  const sourceRoot = join(import.meta.dirname!, '..', 'src');
  return readdirSync(sourceRoot, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /^open-.*\.tsx$/.test(entry.name))
    .map((entry) => {
      const source = readFileSync(`${entry.parentPath}/${entry.name}`, 'utf8');
      const decorator = /@element\(\s*'([^']+)'/.exec(source);
      if (decorator !== null) return decorator[1]!;
      // A generated (function) component declares its platform facts through
      // the sidecar and takes its tag from the published `exports` subpath,
      // which the site rule pins to the file stem.
      if (source.includes('export const openElement')) {
        return entry.name.replace(/\.tsx$/, '');
      }
      throw new Error(`${entry.name}: no @element('<tag>') or openElement sidecar declaration`);
    })
    .sort();
}

test('generated UI manifest covers every shipped component', () => {
  const manifest = buildManifest();
  expect(manifest.packageName).toEqual('@openelement/ui');
  expect(manifest.$comment).toContain('GENERATED FILE');
  // (1) Pin the published set: an addition, deletion or rename must fail here.
  expect(tagsDeclaredInSource()).toEqual([...PUBLISHED_TAGS].sort());
  // (2) Every component declared in source must reach the manifest.
  expect(manifest.declarations.map((declaration) => declaration.tagName).sort()).toEqual(
    tagsDeclaredInSource(),
  );
  for (const declaration of manifest.declarations) {
    expect(declaration.className, `${declaration.tagName} missing className`).toBeTruthy();
    expect(declaration.openElement?.ssr).toEqual(true);
    expect(declaration.openElement?.dsd).toEqual(true);
  }
  // The `PUBLISHED_TAGS` pin above keeps the shipped set explicit (renaming a
  // component is a breaking change and must be visible there). This asserts the
  // other half:
  // every `open-*.tsx` under src/ reached the manifest. Without it a file that
  // stops declaring the class shape is dropped from the manifest, the CEM, the
  // packed artifact and the API reference while every gate stays green — the
  // generator now refuses that skip, and this pins the refusal to reality.
  const sources = readdirSync(new URL('../src/', import.meta.url), {
    recursive: true,
    withFileTypes: true,
  })
    .filter((entry) => !entry.isDirectory() && /^open-.*\.tsx$/.test(entry.name))
    .map((entry) => `@openelement/ui/${entry.name.replace(/\.tsx$/, '')}`);
  expect(
    manifest.declarations.map((declaration) => declaration.openElement?.module).sort(),
    'every open-*.tsx must be represented in the manifest',
  ).toEqual(sources.sort());
});
