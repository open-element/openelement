/**
 * client-island-entries.ts — build the ClientIslandEntry list for the island
 * client entry.
 *
 * Single source of truth (#951) shared by the production client build
 * (cli/build-client.ts) and the dev island client plugin
 * (dev-island-client.ts): both feed generateClientEntry() and must resolve
 * module paths, hydration strategies and ssr/dsd coercion identically.
 */

import { dirname, resolve } from 'pathe';

import type { HydrationStrategy } from '../../framework.ts';
import type { IslandDecl } from '@openelement/protocol/ssg';

import { fsPathToModuleSpecifier } from './module-specifier.ts';
import { resolveIslandHydrate, resolveIslandSsrDsd } from './island-scanner.ts';
import {
  ownsGeneratedLaneKind,
  readGeneratedElementHost,
} from './generated-element-host-metadata.ts';
import type { ClientIslandDeliveryEntry, IslandDeliveryStrategy } from './delivery.ts';

type ScannedIslandMeta = Partial<IslandDecl> & {
  scopedElements?: ClientIslandDeliveryEntry['scopedElements'];
  hydrate?: IslandDeliveryStrategy;
  media?: string;
  tags?: readonly string[];
  tagNames?: readonly string[];
  exportNames?: Readonly<Record<string, string>>;
};

export function buildClientIslandEntries(options: {
  root: string;
  islandsDir: string;
  islandTagNames: string[];
  /** Relative file paths for local islands (preserves subdirectory structure). */
  islandFiles: string[];
  /** Local island metadata indexed by tag name. */
  islandMeta: Record<string, Partial<IslandDecl>>;
  packageIslandDecls: IslandDecl[];
  compilerBehaviorDecls?: IslandDecl[];
  upgradeStrategy?: HydrationStrategy;
}): ClientIslandDeliveryEntry[] {
  const {
    root,
    islandsDir,
    islandTagNames,
    islandFiles,
    islandMeta,
    packageIslandDecls,
    compilerBehaviorDecls = [],
    upgradeStrategy,
  } = options;

  return [
    ...islandTagNames.map((tagName: string, i: number) => {
      const meta = islandMeta[tagName] as ScannedIslandMeta | undefined;
      const strategy = resolveIslandHydrate(
        meta?.hydrate as IslandDeliveryStrategy | undefined,
        upgradeStrategy,
      ) as IslandDeliveryStrategy;
      // M11-3 lane fact: the scan's compiler-owned generated-host identity is
      // the ONE source, and its verdict is the identity owner's ONE predicate —
      // never a second kind list here (see ownsGeneratedLaneKind).
      const generatedLane = ownsGeneratedLaneKind(readGeneratedElementHost(meta)?.kind);
      const owner = resolve(root, islandsDir, islandFiles[i] || tagName + '.ts');
      const scopedElements =
        meta?.scopedElements &&
        Object.fromEntries(
          Object.entries(meta.scopedElements).map(([name, binding]) => [
            name,
            {
              ...binding,
              modulePath: binding.modulePath.startsWith('.')
                ? fsPathToModuleSpecifier(resolve(dirname(owner), binding.modulePath), root)
                : binding.modulePath,
            },
          ]),
        );
      return {
        ...(scopedElements ? { scopedElements } : {}),
        tagName,
        // The Vite specifier omits the installation directory for local files.
        modulePath: fsPathToModuleSpecifier(owner, root),
        isPackage: false,
        strategy,
        ...(generatedLane ? { generatedLane: true as const } : {}),
        ...(strategy === 'media' && meta?.media !== undefined ? { media: meta.media } : {}),
        ...(meta?.tags !== undefined ? { tags: meta.tags } : {}),
        ...(meta?.tagNames !== undefined ? { tagNames: meta.tagNames } : {}),
        ...(meta?.exportNames !== undefined ? { exportNames: meta.exportNames } : {}),
        ...resolveIslandSsrDsd(meta ?? {}),
        reason: meta?.reason,
      };
    }),
    ...[...compilerBehaviorDecls, ...packageIslandDecls].map((island) => {
      const delivery = island as IslandDecl & {
        media?: string;
        tags?: readonly string[];
        tagNames?: readonly string[];
        exportNames?: Readonly<Record<string, string>>;
      };
      const strategy = resolveIslandHydrate(
        (island as IslandDecl & { hydrate?: IslandDeliveryStrategy }).hydrate,
        upgradeStrategy,
      ) as IslandDeliveryStrategy;
      // M11-3 lane fact, SAME single source as the local branch: the package
      // declaration carries the compiler-owned generated-host identity the
      // manifest published (`buildPackageIslandDecls`) or the scan resolved
      // (`attachPackageIslandHostIdentities`). Read it through the one accessor
      // and the identity owner's one verdict — never re-derive it from a
      // published name, and never re-list the owned kinds here.
      const generatedLane = ownsGeneratedLaneKind(readGeneratedElementHost(island)?.kind);
      return {
        tagName: island.tagName,
        modulePath: island.modulePath,
        isPackage: island.source === 'package' || island.isPackage === true,
        ...(generatedLane ? { generatedLane: true as const } : {}),
        // #638: forward the named export so the client factory reads
        // mod[exportName] (UI package chunks dropped `export default`).
        exportName: island.exportName,
        strategy,
        ...(strategy === 'media' && delivery.media !== undefined ? { media: delivery.media } : {}),
        ...(delivery.tags !== undefined ? { tags: delivery.tags } : {}),
        ...(delivery.tagNames !== undefined ? { tagNames: delivery.tagNames } : {}),
        ...(delivery.exportNames !== undefined ? { exportNames: delivery.exportNames } : {}),
        ...resolveIslandSsrDsd(island),
        reason: island.reason,
      };
    }),
  ];
}
