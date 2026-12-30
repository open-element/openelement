/**
 * recipe-island-plan.ts — the host-state slices the recipe-scan publishers share
 * (A18-04 I2/I3).
 *
 * The client build's inline builder and the dev server each derive the same two
 * things from the same host facts:
 *
 * 1. the island SEEDS the recipe scan walks (each local island's absolute module
 *    file + the root kind its generated-element site resolves), and
 * 2. the DELIVERY IDENTITIES the package-sheet join needs (A18-04 I3): the
 *    island's delivery tag, its authored root and its resolved client-only
 *    phase, so a precompiled component package's declared sheets are delivered
 *    to the right root through the right carrier.
 *
 * One derivation here, because both hosts must see the same island inventory:
 * a host that built its own seed list and its own delivery list could make the
 * scan and the delivery join disagree about which island owns which sheet.
 */

import { normalizeSeparators } from '@openelement/element/internal/build-utils';
import { join } from 'pathe';
import { stableModuleId, type GeneratedElementSite } from '@openelement/compiler';
import type { IslandDecl } from '@openelement/protocol/ssg';
import type { RecipeModuleGraphScan, RecipeModuleIslandSeed } from './recipe-module-graph.ts';
import { readGeneratedElementHost } from './ssg/generated-element-host-metadata.ts';
import {
  applyPackageComponentStyleDeclarations,
  packageSheetSpecifiers,
  type PackageComponentStyleTarget,
} from './ssg/package-component-styles.ts';

/** The host's generated-element site resolver (the compiler host hook shape). */
export type GeneratedElementSiteResolver = (moduleId: string) => GeneratedElementSite | null;

/** One local island the plan derives a seed and a delivery identity for. */
export interface RecipeIslandPlanIsland {
  /** The island's delivery tag; absent for a host that has not scanned it yet. */
  readonly tagName?: string;
  /** The islands-dir-relative source path. */
  readonly filePath: string;
}

/**
 * Pair a host's tag-name list with its islands-dir-relative file list: both
 * hosts hold the same inventory as two parallel lists, and an island with no
 * tag yet (a host that has not scanned it) still gets its scan seed.
 */
export function recipeIslandPlanEntries(
  tagNames: readonly string[] | undefined,
  filePaths: readonly string[] | undefined,
): RecipeIslandPlanIsland[] {
  const files = filePaths ?? [];
  const count = Math.max(files.length, tagNames?.length ?? 0);
  const islands: RecipeIslandPlanIsland[] = [];
  for (let index = 0; index < count; index += 1) {
    const tagName = tagNames?.[index];
    const filePath = files[index] ?? (tagName === undefined ? undefined : `${tagName}.ts`);
    if (filePath === undefined) continue;
    islands.push({ ...(tagName === undefined ? {} : { tagName }), filePath });
  }
  return islands;
}

/** Inputs for {@link recipeIslandPlan}. */
export interface RecipeIslandPlanInput {
  /** The Vite project root (stable module-id anchor). */
  readonly root: string;
  /** The resolved islands directory (absolute). */
  readonly islandsDir: string;
  /** The workspace root, when the host knows it (the second identity anchor). */
  readonly workspaceRoot?: string;
  /** The local island inventory, in delivery order. */
  readonly islands: readonly RecipeIslandPlanIsland[];
  /** Tag → the scanned sidecar facts (authored root + resolved phase). */
  readonly meta: Readonly<Record<string, Partial<IslandDecl>>>;
  /** The host's generated-element site resolver (the root-kind fact). */
  readonly site: (stableModuleId: string) => GeneratedElementSite | null;
}

/** What a host takes from {@link recipeIslandPlan}. */
export interface RecipeIslandPlan {
  /** The island seeds the recipe scan walks. */
  readonly seeds: () => readonly RecipeModuleIslandSeed[];
  /** The A18-04 I3 package-sheet delivery join for a finished scan. */
  readonly join: (scan: RecipeModuleGraphScan) => void;
  /**
   * Wrap the host's generated-element site resolver so a CLIENT-ONLY SHADOW
   * island's composed package sheets reach the compiler as its
   * {@link GeneratedElementSite.styles} fact. No other island shape is
   * touched: its package sheets already have a carrier (document link / DSD
   * marked link), and the compiler emitting an import there would be a second
   * delivery of one resource.
   */
  readonly siteWithPackageStyles: (
    site: GeneratedElementSiteResolver,
  ) => GeneratedElementSiteResolver;
  /**
   * The composed package-sheet specifiers for one island the plan joined, or
   * undefined when no client-only shadow adoption applies.
   */
  readonly packageStyles: (stableModuleId: string) => readonly string[] | undefined;
}

/** Authored-root + phase facts the scanned `islandMeta` carries per tag. */
type IslandSidecarFacts = Partial<IslandDecl> & {
  readonly root?: 'light' | 'shadow' | 'closed';
};

/**
 * Derive the shared seed + delivery plan from the host's scanned island
 * inventory. Pure: the scan and the join read ONE island list.
 */
export function recipeIslandPlan(
  styleContext: object,
  input: RecipeIslandPlanInput,
): RecipeIslandPlan {
  /** Client-only shadow islands' composed package-sheet specifiers (I3). */
  const clientOnlySheetSpecifiers = new Map<string, readonly string[]>();
  const islands = input.islands.map((island) => {
    const moduleId = join(input.root, input.islandsDir, island.filePath);
    const stableId = stableModuleId(moduleId, input.root, input.workspaceRoot);
    const root =
      (island.tagName === undefined
        ? undefined
        : (input.meta[island.tagName] as IslandSidecarFacts)?.root) ??
      input.site(stableId)?.root ??
      'light';
    const seed: RecipeModuleIslandSeed = {
      file: moduleId,
      rootKind: root === 'light' ? 'light' : 'shadow',
    };
    return { island, seed, stableId };
  });
  const targets = (): PackageComponentStyleTarget[] =>
    islands.flatMap(({ island, seed, stableId }) => {
      if (island.tagName === undefined) return [];
      // The host refreshes these rows from the recipe scan before joining.
      const meta = input.meta[island.tagName] as IslandSidecarFacts | undefined;
      return [
        {
          tagName: island.tagName,
          moduleId: seed.file,
          stableModuleId: stableId,
          filePath: island.filePath,
          root: meta?.root ?? 'light',
          clientOnly: meta?.ssr === false,
          dsdProducer: meta?.dsd !== false && readGeneratedElementHost(meta)?.kind === 'producer',
        },
      ];
    });
  return {
    seeds: () => islands.map((entry) => entry.seed),
    join: (scan) => {
      const deliveryTargets = targets();
      applyPackageComponentStyleDeclarations(styleContext, {
        scan,
        islands: deliveryTargets,
        islandsDir: input.islandsDir,
      });
      clientOnlySheetSpecifiers.clear();
      for (const target of deliveryTargets) {
        if (!target.clientOnly || target.root === 'light') continue;
        const specifiers = packageSheetSpecifiersForIsland(scan, target);
        if (specifiers.length > 0) {
          clientOnlySheetSpecifiers.set(target.stableModuleId, specifiers);
        }
      }
    },
    siteWithPackageStyles: (site) => (moduleId) => {
      const facts = site(moduleId);
      if (facts === null) return null;
      const styles = clientOnlySheetSpecifiers.get(moduleId);
      return styles === undefined ? facts : { ...facts, styles };
    },
    packageStyles: (stableModuleId) => clientOnlySheetSpecifiers.get(stableModuleId),
  };
}

/**
 * The carrier specifiers the I3 delivery join registered for one island (the
 * file's only derivation is `package-component-styles.ts`; this reads the SAME
 * scan facts the join reads, through the same path helper, so the compiler
 * import and the style edge can never name different edges).
 */
function packageSheetSpecifiersForIsland(
  scan: Pick<RecipeModuleGraphScan, 'packageSheetsByIsland'>,
  target: PackageComponentStyleTarget,
): readonly string[] {
  return packageSheetSpecifiers(
    normalizeSeparators(target.moduleId),
    scan.packageSheetsByIsland.get(target.stableModuleId) ?? [],
  );
}
