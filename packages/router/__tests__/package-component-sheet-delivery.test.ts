/**
 * A18-04 I3 — the PRECOMPILED component package's sheet DELIVERY join
 * (ADR-0186 D-5).
 *
 * `applyPackageComponentStyleDeclarations` turns the recipe scan's per-island
 * declared-package-sheet attribution into island style declarations — the SAME
 * carrier a local island's authored `openElement.styles` list uses — so the
 * shipped style pipeline is the only emitter. These rows pin:
 *
 * - the light/shadow ROOT scope decision (the carrier record's root is what
 *   `islandStyleScopeTag` turns into the `@scope (<tag>)` projection or the
 *   verbatim shadow bytes);
 * - the SPECIFIER derivation: the registered relative specifier resolves through
 *   the compiler's own edge-key derivation to exactly the sheet file I2
 *   validated (no second copy, no package-root convention);
 * - authored declarations merge instead of being overwritten, and a
 *   re-derivation replaces (never appends) a previous join;
 * - a record the join CREATED leaves the carrier when the composition stops;
 * - a CLIENT-ONLY shadow island is a coded refusal (no DSD template, no
 *   compiler-emitted import: the sheet could only be dropped silently) while a
 *   client-only LIGHT island is deliverable through the document link.
 */

import { buildStyles } from '../src/vite/internal/build-styles.ts';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, test } from 'vitest';
import { clearStyleRequests, registerStyleEdges } from '../src/vite/internal/style-requests.ts';
import {
  islandStyleDeclarationFor,
  islandStyleDeclarations,
  registerIslandStyleDeclaration,
  resetIslandStyleDeclarations,
} from '../src/vite/internal/island-style-declarations.ts';
import {
  applyPackageComponentStyleDeclarations,
  type PackageComponentStyleTarget,
} from '../src/vite/internal/ssg/package-component-styles.ts';
import { recipeIslandPlan } from '../src/vite/internal/recipe-island-plan.ts';
import type { RecipeModuleGraphScan } from '../src/vite/internal/recipe-module-graph.ts';

const styleContext = {};

const ROOT = mkdtempSync(join(tmpdir(), 'oe-package-component-styles-'));
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

const ISLANDS_DIR = join(ROOT, 'app/components');
const ISLAND_FILE = join(ISLANDS_DIR, 'stock-card.tsx');
const SHEET_FILE = join(ROOT, 'node_modules/@acme/leaf-kit/styles/leaf.css');
const STABLE_ISLAND = 'app/components/stock-card.tsx';

/** A scan answering one island's composed package sheet(s). */
function scanWith(sheets: readonly { specifier: string; file: string }[]): RecipeModuleGraphScan {
  return {
    packageSheetsByIsland: sheets.length === 0 ? new Map() : new Map([[STABLE_ISLAND, sheets]]),
  } as unknown as RecipeModuleGraphScan;
}

function target(overrides: Partial<PackageComponentStyleTarget> = {}): PackageComponentStyleTarget {
  return {
    tagName: 'stock-card',
    moduleId: ISLAND_FILE,
    stableModuleId: STABLE_ISLAND,
    filePath: 'stock-card.tsx',
    root: 'light',
    clientOnly: false,
    ...overrides,
  };
}

const SHEET = { specifier: './styles/leaf.css', file: SHEET_FILE };

beforeEach(() => {
  // The join keeps no global state: the carrier reset destroys its per-record
  // payload (`packageJoin`) together with the records it describes.
  resetIslandStyleDeclarations(styleContext);
  clearStyleRequests(styleContext);
});

describe('package component sheet delivery join', () => {
  test('a light island gets a scoped declaration whose specifier names the validated sheet', () => {
    applyPackageComponentStyleDeclarations(styleContext, {
      scan: scanWith([SHEET]),
      islands: [target()],
      islandsDir: ISLANDS_DIR,
    });
    const declaration = islandStyleDeclarationFor(styleContext, ISLAND_FILE);
    expect(declaration).toBeDefined();
    expect(declaration).toMatchObject({ tagName: 'stock-card', root: 'light' });
    expect(declaration!.specifiers).toHaveLength(1);
    // The authored-form specifier is the sheet file relative to the island
    // module's directory: the form the compiler's registry turns back into the
    // exact absolute file (the pipeline's only read source).
    expect(declaration!.specifiers[0]).toEqual('../../node_modules/@acme/leaf-kit/styles/leaf.css');
    registerStyleEdges(styleContext, declaration!.moduleId, declaration!.specifiers, 'stock-card');
    const requests = [...buildStyles(styleContext).requests.values()];
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ file: SHEET_FILE, scopeTag: 'stock-card' });
  });

  test('a client-only shadow island declares the sheet with NO scope', () => {
    applyPackageComponentStyleDeclarations(styleContext, {
      scan: scanWith([SHEET]),
      islands: [target({ root: 'shadow', clientOnly: true })],
      islandsDir: ISLANDS_DIR,
    });
    const declaration = islandStyleDeclarationFor(styleContext, ISLAND_FILE);
    expect(declaration).toMatchObject({ root: 'shadow' });
    // A shadow record yields no scope tag, so the sheet ships exactly as
    // authored (the compiled pipeline's ONE scope decision).
    registerStyleEdges(styleContext, declaration!.moduleId, declaration!.specifiers, undefined);
    expect([...buildStyles(styleContext).requests.values()][0]!.scopeTag).toBeUndefined();
  });

  test('an authored declaration is merged, and a re-derivation replaces the join', () => {
    const ownSheet = join(ISLANDS_DIR, 'card.css');
    mkdirSync(ISLANDS_DIR, { recursive: true });
    writeFileSync(ownSheet, '.card{}');
    // What the island scan authored (`openElement.styles`).
    registerIslandStyleDeclaration(styleContext, {
      tagName: 'stock-card',
      root: 'light',
      moduleId: ISLAND_FILE,
      filePath: 'stock-card.tsx',
      islandsDir: ISLANDS_DIR,
      specifiers: ['./card.css'],
    });
    const joinPackages = (): void =>
      applyPackageComponentStyleDeclarations(styleContext, {
        scan: scanWith([SHEET]),
        islands: [target()],
        islandsDir: ISLANDS_DIR,
      });
    joinPackages();
    joinPackages();
    expect(islandStyleDeclarationFor(styleContext, ISLAND_FILE)!.specifiers).toEqual([
      './card.css',
      '../../node_modules/@acme/leaf-kit/styles/leaf.css',
    ]);
    // The composition stops: the authored sheet stays, the join does not.
    applyPackageComponentStyleDeclarations(styleContext, {
      scan: scanWith([]),
      islands: [target()],
      islandsDir: ISLANDS_DIR,
    });
    expect(islandStyleDeclarationFor(styleContext, ISLAND_FILE)!.specifiers).toEqual([
      './card.css',
    ]);
  });

  test('a specifier the authored list and the package join SHARE survives the join stopping', () => {
    // The island authors the same relative path a composed package declares
    // (e.g. a sheet re-exported through the island directory). The join stores
    // the authored list verbatim on the record, so a stop-composing derivation
    // restores it instead of subtracting the shared specifier from both lists.
    const shared = '../../node_modules/@acme/leaf-kit/styles/leaf.css';
    registerIslandStyleDeclaration(styleContext, {
      tagName: 'stock-card',
      root: 'light',
      moduleId: ISLAND_FILE,
      filePath: 'stock-card.tsx',
      islandsDir: ISLANDS_DIR,
      specifiers: ['./card.css', shared],
    });
    applyPackageComponentStyleDeclarations(styleContext, {
      scan: scanWith([SHEET]),
      islands: [target()],
      islandsDir: ISLANDS_DIR,
    });
    expect(islandStyleDeclarationFor(styleContext, ISLAND_FILE)!.specifiers).toEqual([
      './card.css',
      shared,
    ]);

    applyPackageComponentStyleDeclarations(styleContext, {
      scan: scanWith([]),
      islands: [target()],
      islandsDir: ISLANDS_DIR,
    });
    expect(islandStyleDeclarationFor(styleContext, ISLAND_FILE)!.specifiers).toEqual([
      './card.css',
      shared,
    ]);
  });

  test('a record the join created leaves the carrier with the composition', () => {
    applyPackageComponentStyleDeclarations(styleContext, {
      scan: scanWith([SHEET]),
      islands: [target()],
      islandsDir: ISLANDS_DIR,
    });
    expect(islandStyleDeclarationFor(styleContext, ISLAND_FILE)).toBeDefined();
    applyPackageComponentStyleDeclarations(styleContext, {
      scan: scanWith([]),
      islands: [target()],
      islandsDir: ISLANDS_DIR,
    });
    expect(islandStyleDeclarationFor(styleContext, ISLAND_FILE)).toBeUndefined();
    expect(islandStyleDeclarations(styleContext)).toHaveLength(0);
  });

  /**
   * A18-04 I3 verifier finding F1 (dev refresh): the join's "created" bookkeeping
   * describes the records of the derivation it ran in. The island scan is the
   * carrier's authority and resets it before every rescan; a record the scan
   * re-authors must NOT inherit the previous derivation's "created by the join"
   * flag, or the next stop-composing re-derivation unregisters the AUTHORED
   * declaration (the authored sheet silently disappears on that refresh).
   */
  test("the island scan's reset invalidates the join's bookkeeping (authored record survives)", () => {
    const joinWith = (sheets: readonly { specifier: string; file: string }[]): void =>
      applyPackageComponentStyleDeclarations(styleContext, {
        scan: scanWith(sheets),
        islands: [target()],
        islandsDir: ISLANDS_DIR,
      });
    // Derivation 1: the island declares no styles; the join CREATES the record.
    joinWith([SHEET]);
    expect(islandStyleDeclarationFor(styleContext, ISLAND_FILE)).toMatchObject({
      specifiers: ['../../node_modules/@acme/leaf-kit/styles/leaf.css'],
    });
    // Derivation 2: the scanner's authoritative reset runs (the scan is
    // authoritative for the carrier) and the island's sidecar now authors a
    // sheet. The same derivation's join still composes the package, merging the
    // two lists onto the record the scan just registered.
    resetIslandStyleDeclarations(styleContext);
    registerIslandStyleDeclaration(styleContext, {
      tagName: 'stock-card',
      root: 'light',
      moduleId: ISLAND_FILE,
      filePath: 'stock-card.tsx',
      islandsDir: ISLANDS_DIR,
      specifiers: ['./card.css'],
    });
    joinWith([SHEET]);
    expect(islandStyleDeclarationFor(styleContext, ISLAND_FILE)!.specifiers).toEqual([
      './card.css',
      '../../node_modules/@acme/leaf-kit/styles/leaf.css',
    ]);
    // Derivation 3: the composition stops. The record is scan-authored, so the
    // authored sheet must survive; only the join's specifier leaves.
    joinWith([]);
    expect(islandStyleDeclarationFor(styleContext, ISLAND_FILE)).toBeDefined();
    expect(islandStyleDeclarationFor(styleContext, ISLAND_FILE)!.specifiers).toEqual([
      './card.css',
    ]);
  });

  test('a client-only LIGHT island is deliverable (the document link is in the HTML)', () => {
    applyPackageComponentStyleDeclarations(styleContext, {
      scan: scanWith([SHEET]),
      islands: [target({ clientOnly: true })],
      islandsDir: ISLANDS_DIR,
    });
    expect(islandStyleDeclarationFor(styleContext, ISLAND_FILE)).toMatchObject({ root: 'light' });
  });

  test('a SERVER-RENDERED shadow composite is a coded refusal, never a silent drop', () => {
    let thrown: unknown;
    try {
      applyPackageComponentStyleDeclarations(styleContext, {
        scan: scanWith([SHEET]),
        islands: [target({ root: 'shadow', clientOnly: false })],
        islandsDir: ISLANDS_DIR,
      });
    } catch (error) {
      thrown = error;
    }
    // A composing shadow island has no compiler-proven DSD host producer, so the
    // marked link could never be declared: the existing shadow-carrier family
    // refuses instead of dropping the sheet.
    expect((thrown as { code?: string } | undefined)?.code).toEqual(
      'OE_ISLAND_STYLE_SHADOW_UNWIRED',
    );
    expect(islandStyleDeclarationFor(styleContext, ISLAND_FILE)).toBeUndefined();
  });

  test('a client-only SHADOW island registers the sheet asset carrier', () => {
    applyPackageComponentStyleDeclarations(styleContext, {
      scan: scanWith([SHEET]),
      islands: [target({ root: 'shadow', clientOnly: true })],
      islandsDir: ISLANDS_DIR,
    });
    // The asset is still emitted through the ONE style pipeline (the compiler's
    // module-graph import the shell adopts resolves to this same edge).
    expect(islandStyleDeclarationFor(styleContext, ISLAND_FILE)).toMatchObject({ root: 'shadow' });
  });

  test('two package sheets are two specifiers in declared order; a shared file is one', () => {
    const second = join(ROOT, 'node_modules/@acme/leaf-kit/styles/extra.css');
    applyPackageComponentStyleDeclarations(styleContext, {
      scan: scanWith([SHEET, { specifier: './styles/extra.css', file: second }, SHEET]),
      islands: [target()],
      islandsDir: ISLANDS_DIR,
    });
    expect(islandStyleDeclarationFor(styleContext, ISLAND_FILE)!.specifiers).toEqual([
      '../../node_modules/@acme/leaf-kit/styles/leaf.css',
      '../../node_modules/@acme/leaf-kit/styles/extra.css',
    ]);
  });
});

describe('client-only shadow compiler hand-off', () => {
  test('the plan adds composed package sheets to a client-only shadow site fact only', () => {
    const plan = recipeIslandPlan(styleContext, {
      root: ROOT,
      islandsDir: 'app/components',
      islands: [
        { tagName: 'stock-card', filePath: 'stock-card.tsx' },
        // The same module, delivered client-only on a shadow root.
        { tagName: 'stock-shadow', filePath: 'stock-shadow.tsx' },
      ],
      meta: {
        'stock-card': { root: 'light' },
        'stock-shadow': { root: 'shadow', ssr: false },
      },
      site: (moduleId) => ({
        tag: moduleId,
        root: moduleId.endsWith('shadow.tsx') ? 'shadow' : 'light',
      }),
    });
    const sheet = { specifier: './styles/badge.css', file: SHEET_FILE };
    plan.join({
      packageSheetsByIsland: new Map([
        ['app/components/stock-card.tsx', [sheet]],
        ['app/components/stock-shadow.tsx', [sheet]],
      ]),
    } as unknown as RecipeModuleGraphScan);
    const site = plan.siteWithPackageStyles((moduleId) => ({ tag: moduleId, root: 'shadow' }));
    // The client-only SHADOW island is the one shape whose delivery is the
    // compiler-emitted module-graph import: its site fact carries the sheet.
    expect(site('app/components/stock-shadow.tsx')).toEqual({
      tag: 'app/components/stock-shadow.tsx',
      root: 'shadow',
      styles: ['../../node_modules/@acme/leaf-kit/styles/leaf.css'],
    });
    // A server-rendered shadow island (the existing DSD carrier) and a light
    // island (the document link) keep their site fact byte-identical.
    expect(site('app/components/stock-card.tsx')).toEqual({
      tag: 'app/components/stock-card.tsx',
      root: 'shadow',
    });
    expect(plan.packageStyles('app/components/stock-card.tsx')).toBeUndefined();
    expect(plan.packageStyles('app/components/stock-shadow.tsx')).toEqual([
      '../../node_modules/@acme/leaf-kit/styles/leaf.css',
    ]);
  });
});
