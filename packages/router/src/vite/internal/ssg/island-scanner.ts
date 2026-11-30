/**
 * Island and package-manifest discovery without executing local island modules.
 *
 * The scan entry points stay here (`scanIslands`, `scanIslandMeta`); the
 * cohesive stages they call live in sibling modules and this module remains the
 * ONE public surface for the rest of the build (the same names, signatures and
 * re-exports the pipeline imported before the split):
 *
 * - `island-meta.ts` — the scanned island record vocabulary;
 * - `island-sidecar-config.ts` — the `defineIslandConfig` literal reader
 *   (with the literal grammar in `island-sidecar-literal.ts`);
 * - `island-style-admission.ts` — Tailwind/package/local style declaration
 *   admission and the build-time declaration carrier;
 * - `package-island-decls.ts` — package declarations with delivery aliases and
 *   the compiler-owned host identity;
 * - `package-manifest-scan.ts` — the package `./manifest` loader and scan;
 * - `delivery.ts` — the delivery strategy resolvers and delivery-tag expansion.
 */
import { createLogger } from '@openelement/element';
import process from 'node:process';
import { join } from 'pathe';
import { stableModuleId } from '@openelement/compiler';
import { normalizeSeparators, pathToTagName } from '@openelement/element/build-utils';
import { resetIslandStyleDeclarations } from '../island-style-declarations.ts';
import {
  buildError,
  ClientAssetErrorCode,
  IslandErrorCode,
} from '../../../internal/error-codes.ts';
import { createGeneratedElementSiteResolver } from '../../generated-element-site.ts';
import { resolveGeneratedElementHost } from './generated-element-host-metadata.ts';
import { safeReadDir, safeReadFile, safeStat } from './route-scanner-fs.ts';
import { resolveIslandSsrDsd } from './delivery.ts';
import { type LocalIslandMeta, type StoredIslandMeta } from './island-meta.ts';
import { readIslandConfig } from './island-sidecar-config.ts';
import { admitIslandStyles } from './island-style-admission.ts';

const log = createLogger('island-scan');

/**
 * Scan islands directory recursively for island files.
 * Returns POSIX-separator paths relative to islandsDir (e.g.,
 * ['my-counter.ts', 'posts/index.ts']). node:path join() emits backslashes on
 * Windows, but these segments become module specifiers and tag names, so they
 * are normalized here (#460); join() still reads them back fine on Windows.
 */
export async function scanIslands(islandsDir: string, relativeDir: string = ''): Promise<string[]> {
  const files: string[] = [];
  const entries = await safeReadDir(islandsDir);

  if (entries === undefined) {
    log.debug(`Islands directory "${islandsDir}" not found`);
    return files;
  }

  for (const entry of entries) {
    if (entry.startsWith('.')) continue;

    const fullPath = join(islandsDir, entry);
    const fileStat = await safeStat(fullPath);
    if (!fileStat) {
      log.debug(`Island file vanished before stat: ${fullPath}`);
      continue;
    }

    const relativePath = relativeDir ? join(relativeDir, entry) : entry;

    if (fileStat.isDirectory()) {
      const subFiles = await scanIslands(fullPath, relativePath);
      files.push(...subFiles);
    } else if (/\.(ts|tsx|js|jsx)$/.test(entry)) {
      files.push(normalizeSeparators(relativePath));
    }
  }

  return files.sort();
}

/**
 * v0.41.0-alpha.1: AST-based — reads island metadata by statically scanning the
 * module source for `export const openElement = defineIslandConfig({ ... })`
 * (see readIslandConfig). Island modules are never executed.
 *
 * Supported form:
 *   export const openElement = defineIslandConfig({ ssr: false, dsd: false, hydrate: 'only' })
 *
 * hydrate:'only' coerces ssr/dsd to false via resolveIslandSsrDsd(). The
 * hydrate fallback chain is NOT applied here — scanIslandMeta records raw
 * authoring intent; resolveIslandHydrate() applies the upgrade-strategy
 * fallback downstream where the configured strategy is known.
 *
 * If a module cannot be read, its metadata is skipped with a structured
 * status: the unreadable module is reported on the scan log (never a silent
 * drop), and the scan result simply carries no record for that file.
 *
 * Delivery-tag ownership is checked HERE, at scan time: this record is keyed
 * by derived tag, so a second file deriving the same tag would silently
 * overwrite the first entry — and every consumer that looks a tag up
 * (build-postprocess, entry-descriptor, build-client) would then read the
 * survivor's sidecar for both files. Two files can collide because
 * pathToTagName is not injective (`a_b.tsx`/`a-b.tsx`, `about.tsx`/
 * `about-page.tsx`, `Card.tsx`/`card.tsx`), so the second claimant fails
 * `ISLAND_TAG_DUPLICATE` with both source paths named. This is the fail-early
 * half of one ownership invariant: the client manifest and the SSR admission
 * guards keep their own fail-late checks (defense in depth), and they only
 * ever see islands a page reaches.
 *
 * M11 prerequisite: the same pass resolves each local island's compiler-owned
 * generated-host identity from the source it just read (one extra compiler
 * call per JSX-bearing island, including `ssr: false` ones — the classification is
 * admission-independent, so the scan never needs a second pass once a consumer
 * asks for it). The host-site fact comes from the existing
 * `createGeneratedElementSiteResolver`, the ONE identity helper the transform
 * hosts use, so the scan's admission and tag cannot diverge from the
 * transform's. The identity is attached to the scanned record as
 * `generatedElementHost`; the internal entry descriptor (`buildEntryDescriptor`)
 * re-attaches it to the scanned local island declarations (delivery aliases
 * included) for server rendering and client delivery planning.
 *
 * `projectRoot` is the compiler identity anchor: the compile call receives
 * `stableModuleId(fullPath, projectRoot)` so refusal diagnostics carry a stable
 * project-relative id. Only the host-site resolver gets
 * the absolute path, because it needs the `islandsDir` segment. Callers pass
 * their real root (the Vite plugin's resolved root, the SSG build's root); the
 * cwd default only serves hosts that never resolved one.
 *
 * Generated-island styles (GH issue #1800): the same pass admits each accepted
 * `styles` declaration into the build-time declaration carrier
 * (`island-style-declarations.ts`, reset first so the scan is authoritative) and
 * refuses it with a coded build error on every lane/root this slice cannot
 * deliver (shadow root: M09-2e owed; non-generated lane: the class island's
 * `static styles` channel owns it). The declaration itself never reaches the
 * public `IslandDecl` shape — it is build metadata, and the existing style plan
 * plus the client asset manifest are its delivery in this slice.
 */
export async function scanIslandMeta(
  islandsDir: string,
  islandFiles: string[],
  projectRoot: string = process.cwd(),
): Promise<Record<string, StoredIslandMeta>> {
  const meta: Record<string, LocalIslandMeta> = {};
  /** tag -> the island file that first wrote it (islandsDir-relative). */
  const tagClaimants = new Map<string, string>();
  // The generated-island style declarations are built from THIS scan, so the
  // scan owns the carrier's authority: a removed `styles` field cannot leave a
  // stale declaration for the client build's style plan (GH issue #1800).
  resetIslandStyleDeclarations();
  // One resolver per scan, over the same root the island loop reads: the
  // generated host site fact is the transform's own admission identity.
  // No routes dir: this scanner walks the ISLANDS directory, and an `.mdx` route is not
  // one of its inputs — the build/dev resolvers answer that virtual id.
  const generatedElementSite = createGeneratedElementSiteResolver(normalizeSeparators(islandsDir));

  for (const filePath of islandFiles) {
    const tagName = pathToTagName(filePath);
    const fullPath = join(islandsDir, filePath);

    const source = await safeReadFile(fullPath);
    if (source === undefined) {
      log.debug(`Unable to read island module for metadata: ${fullPath}`);
      continue;
    }

    const islandConfig = readIslandConfig(source);
    if (!islandConfig) continue;

    // A declared tag must agree with the tag the path derives. The resolver
    // ranks a declared tag above the path convention, so a disagreement would
    // ship an element whose descriptor names the authored tag while the island
    // entry registers (and the client entry splits) the path-derived one — two
    // identities for one module, i.e. an unregistered element. Fail closed with
    // the existing producer code instead of picking a winner.
    if (islandConfig.tag !== undefined && islandConfig.tag !== tagName) {
      throw buildError(
        IslandErrorCode.TAGS,
        `Island "${filePath}" declares openElement.tag "${islandConfig.tag}" but its path ` +
          `derives "${tagName}". The declared tag outranks the path convention, so the two ` +
          'identities would disagree: keep the declaration equal to the derived tag, or move ' +
          'the module out of the islands directory and declare its tag where no path owns it.',
      );
    }

    // readIslandConfig() already rejects unsupported hydrate values.
    const hydrate = islandConfig.hydrate;

    const { ssr, dsd } = resolveIslandSsrDsd({
      ssr: islandConfig.ssr,
      dsd: islandConfig.dsd,
      hydrate,
      media: islandConfig.media,
    });

    const claimant = tagClaimants.get(tagName);
    if (claimant !== undefined) {
      throw buildError(
        ClientAssetErrorCode.ISLAND_TAG_DUPLICATE,
        `Derived tag "${tagName}" is claimed by two island files: "${claimant}" and ` +
          `"${filePath}" — each island derives its tag from its path, so rename one file`,
      );
    }
    tagClaimants.set(tagName, filePath);

    // Refusal diagnostics use the project-anchored compiler identity.
    // The host-site resolver uses the absolute path to locate the islandsDir
    // segment.
    const absoluteModuleId = normalizeSeparators(fullPath);
    const moduleId = stableModuleId(absoluteModuleId, projectRoot);
    const generatedElementHost = resolveGeneratedElementHost({
      source,
      moduleId,
      filePath,
      root: islandConfig.root,
      // The same host-side site fact the compiler transform resolves for this
      // module path (M09-1b); null means this host never admits the module.
      site: generatedElementSite(absoluteModuleId),
    });
    // The generated-island `styles` declaration (GH issue #1800): admitted only
    // on the one lane/root this slice can deliver (light-root generated island),
    // and refused with a coded build error everywhere else — never dropped.
    const styles =
      islandConfig.styles === undefined
        ? undefined
        : admitIslandStyles({
            filePath,
            tagName,
            islandsDir,
            absoluteModuleId,
            identity: generatedElementHost,
            styles: islandConfig.styles,
            // The RESOLVED phase, not the raw `ssr` key: the scanner coerces
            // `hydrate: 'only'` to client-only below, and the compiler's
            // sidecar read applies the same resolution. One fact, two readers.
            clientOnly: ssr === false,
            // Only the `lane-refused` fallback (a composing island the
            // single-module compile cannot see through, #1847) reads this: for
            // every admitted identity the compiler-resolved kind already names
            // the root. Undefined is the light default.
            root: islandConfig.root,
          });

    meta[tagName] = {
      tagName,
      filePath,
      generatedElementHost,
      ssr,
      dsd,
      hydrate,
      ...(islandConfig.media === undefined ? {} : { media: islandConfig.media }),
      ...(styles === undefined || styles.length === 0 ? {} : { styles }),
      ...(islandConfig.root === undefined ? {} : { root: islandConfig.root }),
      ...(islandConfig.delegatesFocus === undefined
        ? {}
        : { delegatesFocus: islandConfig.delegatesFocus }),
      ...(islandConfig.formAssociated === undefined
        ? {}
        : { formAssociated: islandConfig.formAssociated }),
      ...(islandConfig.properties === undefined ? {} : { properties: islandConfig.properties }),
      ...(islandConfig.tag === undefined ? {} : { tag: islandConfig.tag }),
      ...(islandConfig.tags === undefined ? {} : { tags: islandConfig.tags }),
      ...(islandConfig.tagNames === undefined ? {} : { tagNames: islandConfig.tagNames }),
      ...(islandConfig.exportNames === undefined ? {} : { exportNames: islandConfig.exportNames }),
      reason:
        hydrate === 'only'
          ? 'local island exports openElement.hydrate=only'
          : islandConfig.ssr === false
            ? 'local island exports openElement.ssr=false'
            : undefined,
    };
  }

  // Narrow the scanned metadata onto the stored decl view; the runtime
  // objects keep their delivery fields (see StoredIslandMeta).
  return meta as Record<string, StoredIslandMeta>;
}

// The public scan-module surface: every name this module exported before the
// split is still exported from here (its owning sibling re-exported). The rest
// of the build imports island scanning from this one module.
export type {
  LocalIslandPropertyConfig,
  LocalIslandPropertyDefault,
  LocalIslandMeta,
  StoredIslandMeta,
} from './island-meta.ts';
export { readIslandConfig } from './island-sidecar-config.ts';
export type { StaticIslandConfig } from './island-sidecar-config.ts';
export {
  admittedTailwindDeclarations,
  packageIslandStyleDeclarations,
  registerPackageIslandStyleDeclarations,
} from './island-style-admission.ts';
export type { PackageIslandStyleFact, PackageIslandStyleHost } from './island-style-admission.ts';
export {
  attachPackageIslandHostIdentities,
  buildPackageIslandDecls,
} from './package-island-decls.ts';
export { loadPackageManifest, scanPackageManifests } from './package-manifest-scan.ts';
export type { PackageManifestLoad } from './package-manifest-scan.ts';
export { expandIslandDeliveryDecl, resolveIslandHydrate, resolveIslandSsrDsd } from './delivery.ts';
export type { DeliveryIslandDecl } from './delivery.ts';
