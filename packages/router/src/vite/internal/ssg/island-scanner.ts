/**
 * Island and package-manifest discovery without executing local island modules.
 *
 * The scan entry points stay here (`scanIslands`, `scanIslandMeta`); the
 * cohesive stages they call live in sibling modules and this module remains the
 * ONE public surface for the rest of the build (the same names, signatures and
 * re-exports the pipeline imported before the split):
 *
 * - `island-sidecar-config.ts` — the `defineIslandConfig` literal reader
 *   (with the literal grammar in `island-sidecar-literal.ts`);
 * - `island-style-admission.ts` — Tailwind/package/local style declaration
 *   admission and the build-time declaration carrier;
 * - `package-island-decls.ts` — package declarations with delivery aliases and
 *   the compiler-owned host identity;
 * - `package-manifest-scan.ts` — the package `./manifest` loader and scan;
 * - `delivery.ts` — the delivery strategy resolvers and delivery-tag expansion.
 */
import type { CompileGeneratedInProject } from '../compiler-project.ts';
import { createLogger } from '@openelement/element';
import process from 'node:process';
import { join } from 'pathe';
import { stableModuleId } from '@openelement/compiler';
import type { IslandDecl } from '@openelement/protocol/ssg';
import { normalizeSeparators, pathToTagName } from '@openelement/element/build-utils';
import { isSourceModulePath } from '../source-extensions.ts';
import type { ModuleScanSources } from '../scan-module-sources.ts';
import { readScannedSource } from '../scan-pass.ts';
import { resetIslandStyleDeclarations } from '../island-style-declarations.ts';
import {
  buildError,
  ClientAssetErrorCode,
  IslandErrorCode,
} from '../../../internal/error-codes.ts';
import { createGeneratedElementSiteResolver } from '../../generated-element-site.ts';
import {
  type GeneratedElementHostIdentity,
  resolveGeneratedElementHost,
} from './generated-element-host-metadata.ts';
import { safeReadDir, safeStat } from './route-scanner-fs.ts';
import { resolveIslandSsrDsd, type IslandDeliveryStrategy } from './delivery.ts';
import { readIslandConfig } from './island-sidecar-config.ts';
import { sidecarSourceFile } from '../component-declaration.ts';
import { admitIslandStyles, isCrossModuleCompositionRefusal } from './island-style-admission.ts';

const log = createLogger('island-scan');

// ─── Scanned island record vocabulary ────────────────────────────────
//
// The record types live in this module rather than a declarations-only
// sibling: a publish-scoped module the packed tarball's runtime module graph
// never reaches has no packed `.js`/`.d.ts`, and the pack gate fails closed on
// it (`@openelement/router: publish-scoped source module ... has no packed .js
// or .d.ts`). Every consumer's type import therefore targets a module the pack
// graph already carries; the split's exported surface is unchanged (the same
// names below were exported from the island metadata module before).

/**
 * One parsed sidecar property entry: the platform facts a typed props member
 * cannot express. The name/type authority is the root component's typed props
 * parameter; the build metadata carries the resolved attribute channel (a
 * missing `attribute` key is already camel-to-kebab'd here) so the compiler
 * lane and the static scan compare one vocabulary.
 */
export interface LocalIslandPropertyConfig {
  /** Resolved attribute name, or null for a property-only channel. */
  attribute: string | null;
  /**
   * True when the sidecar spells `attribute` explicitly. Non-primitive
   * property-only rows require the explicit `false`; an omitted key would
   * derive a kebab attribute and open the JSON-attribute path.
   */
  attributeExplicit: boolean;
  /** Reflect property writes back to the attribute. */
  reflect: boolean;
  /** Declared default (primitive literal, literal graph, or trustedHtml literal). */
  default?: LocalIslandPropertyDefault;
}

/**
 * The statically provable sidecar default vocabulary: a primitive, a bounded
 * recursively literal array/object graph, or the literal HTML string of a
 * canonical `trustedHtml('<literal>')` default. The compiler lane pairs the
 * trustedHtml tag with a `TrustedHtml`-typed member and brands it in the shell.
 */
export type LocalIslandPropertyDefault =
  | string
  | number
  | boolean
  | null
  | readonly LocalIslandPropertyDefault[]
  | { readonly [key: string]: LocalIslandPropertyDefault }
  | { readonly trustedHtml: string };

/** Local island metadata indexed by tag name. */
export interface LocalIslandMeta {
  scopedElements?: import('./delivery.ts').ScopedElements;
  tagName: string;
  filePath: string;
  ssr?: boolean;
  dsd?: boolean;
  hydrate?: IslandDeliveryStrategy;
  /** Required when hydrate is media; kept as build metadata, not runtime. */
  media?: string;
  /**
   * The island's declared stylesheets (`IslandConfig.styles`, GH issue #1800).
   * The build-time record is the scanned metadata's copy of the declaration;
   * the style-edge plan reads it through `island-style-declarations.ts`, which
   * this same scan writes. It is build metadata: the public `IslandDecl`
   * protocol shape is unchanged and no renderer consumes this list — the
   * generated element's delivery is the emitted asset plus, per root/delivery
   * shape, the DSD marked `<link>`, the document head entry, or the client
   * module-graph import the shell adopts (2026-11-20).
   */
  styles?: string[];
  /**
   * Composing server-rendered shadow styles deferred until the post-recipe
   * generated-host refresh proves a DSD host producer (B2-05). Absent once
   * admitted or when no recipe refresh follows.
   */
  pendingShadowStyles?: string[];
  /**
   * Composing `scopedElements` check deferred until the post-recipe
   * generated-host refresh proves a DSD host producer.
   */
  pendingScopedElementsCheck?: true;
  /**
   * The root family the sidecar declares: `'light'`, or `'shadow'` for the DSD
   * default. Absent when the author pinned none: the compiled program's own
   * root decision stands, and the generated shell applies its `light` default.
   */
  root?: 'light' | 'shadow' | 'closed';
  /**
   * The tag this island's sidecar declares EXPLICITLY (`openElement.tag`), or
   * undefined when it declares none. The generated-element site resolver reads
   * this as its second resolution source: a module the path convention and the
   * package manifests both miss (a page-local component under `app/site-ui/`)
   * is admitted only through an authored tag, so the identity is authored
   * rather than inferred. For an island under `islandsDir` a declared tag must
   * agree with the derived one; the scan refuses a disagreement instead of
   * shipping an element whose descriptor and registration disagree.
   */
  tag?: string;
  /**
   * M11 prerequisite — the compiler-owned generated-host identity resolved by
   * this scan from the source it already read (see
   * `generated-element-host-metadata.ts`). Build-only metadata that rides the
   * existing scanned record; the public `IslandDecl` shape is unchanged and the
   * internal entry descriptor (`buildEntryDescriptor`) is its one consumer so
   * far — it re-attaches the fact to the scanned local island declarations, and
   * no renderer/registration consumer reads it yet. It is produced by the one
   * scan the build and the dev island rescan share, so it cannot go stale
   * without the descriptor.
   */
  generatedElementHost?: GeneratedElementHostIdentity;
  /**
   * Native `delegatesFocus` fact for the island's shadow root. Declared next
   * to `root` because it is only meaningful with `root: 'shadow'`; the static
   * scan refuses `true` with any other root, and the compiler lane re-reads
   * the same field from the authored sidecar (the same seam as `root`).
   */
  delegatesFocus?: boolean;
  /**
   * Associate the generated element host with its surrounding form. The form
   * value is the declared string property named `value`; optional boolean
   * `required`/`disabled` properties map the required/valueMissing and
   * fieldset-disabled behavior. No `formValue` field exists.
   */
  formAssociated?: boolean;
  /**
   * The island element's declared primitive properties, keyed by the typed
   * props member name. Parsed from the same sidecar as the delivery facts; the
   * compiler lane re-reads it and cross-checks it against the props type.
   */
  properties?: Record<string, LocalIslandPropertyConfig>;
  /** Optional one-to-many custom-element capability names. */
  tags?: string[];
  /** Alias accepted by generated artifact producers. */
  tagNames?: string[];
  /** Named constructor exports keyed by delivered tag. */
  exportNames?: Record<string, string>;
  reason?: string;
}

/** Island metadata stored in the build context. */
export type StoredIslandMeta = LocalIslandMeta & Partial<IslandDecl>;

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
    } else if (isSourceModulePath(entry)) {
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
 * refuses a declaration this host cannot deliver with a coded build error.
 * The declarations travel through the style plan and emitted assets.
 */
export async function scanIslandMeta(
  islandsDir: string,
  islandFiles: string[],
  projectRoot: string = process.cwd(),
  projectCompiler?: CompileGeneratedInProject,
  /**
   * The pass-scoped scan sources of the pass that owns this island scan
   * (DUP-02). The route scan / declared-tag scan / walks that run in the SAME
   * pass have already read an island module through the memo when they reached
   * it, so the metadata read is served from the pass instead of hitting the
   * disk again; absent means "read for yourself" (a direct scan, the SSG
   * phase), exactly the pre-DUP-02 behavior.
   */
  sources?: ModuleScanSources,
  styleContext: object = {},
  options: { readonly deferComposingShadowStyles?: boolean } = {},
): Promise<Record<string, StoredIslandMeta>> {
  const meta: Record<string, LocalIslandMeta> = {};
  /** tag -> the island file that first wrote it (islandsDir-relative). */
  const tagClaimants = new Map<string, string>();
  // The generated-island style declarations are built from THIS scan, so the
  // scan owns the carrier's authority: a removed `styles` field cannot leave a
  // stale declaration for the client build's style plan (GH issue #1800).
  resetIslandStyleDeclarations(styleContext);
  // One resolver per scan, over the same root the island loop reads: the
  // generated host site fact is the transform's own admission identity.
  // No routes dir: this scanner walks the ISLANDS directory, and an `.mdx` route is not
  // one of its inputs — the build/dev resolvers answer that virtual id.
  const generatedElementSite = createGeneratedElementSiteResolver(normalizeSeparators(islandsDir));

  for (const filePath of islandFiles) {
    const tagName = pathToTagName(filePath);
    const fullPath = join(islandsDir, filePath);

    const source = await readScannedSource(sources, fullPath);
    if (source === undefined) {
      log.debug(`Unable to read island module for metadata: ${fullPath}`);
      continue;
    }

    // DUP-06: the scan pass's ONE parse of this module backs the sidecar read;
    // the declared-tag scan and the walks that parse the same module later in
    // this pass hit the same AST memo.
    const islandConfig = readIslandConfig(source, sidecarSourceFile(source, fullPath, sources));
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
      project:
        projectCompiler === undefined ? undefined : { file: fullPath, compile: projectCompiler },
      root: islandConfig.root,
      // The same host-side site fact the compiler transform resolves for this
      // module path (M09-1b); null means this host never admits the module.
      site: generatedElementSite(absoluteModuleId),
    });
    // The generated-island `styles` declaration (GH issue #1800 / B2-05):
    // when a recipe refresh follows this scan, defer composing server-rendered
    // shadow islands until `refreshGeneratedElementHostIdentities` proves
    // whether the cross-module compile emits a DSD host producer. Standalone
    // callers keep immediate fail-closed refusal.
    const deferShadowStyles =
      options.deferComposingShadowStyles === true &&
      islandConfig.styles !== undefined &&
      ssr !== false &&
      (islandConfig.root === 'shadow' || islandConfig.root === 'closed') &&
      isCrossModuleCompositionRefusal(generatedElementHost);
    const styles =
      islandConfig.styles === undefined || deferShadowStyles
        ? undefined
        : admitIslandStyles(styleContext, {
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

    const deferScopedElements =
      options.deferComposingShadowStyles === true &&
      islandConfig.scopedElements !== undefined &&
      isCrossModuleCompositionRefusal(generatedElementHost);
    if (
      islandConfig.scopedElements &&
      !deferScopedElements &&
      generatedElementHost.kind !== 'producer'
    ) {
      throw buildError(
        IslandErrorCode.TAGS,
        `${filePath}: scopedElements requires a generated shadow owner`,
      );
    }
    meta[tagName] = {
      ...(islandConfig.scopedElements ? { scopedElements: islandConfig.scopedElements } : {}),
      tagName,
      filePath,
      generatedElementHost,
      ssr,
      dsd,
      hydrate,
      ...(islandConfig.media === undefined ? {} : { media: islandConfig.media }),
      ...(styles === undefined || styles.length === 0 ? {} : { styles }),
      ...(deferShadowStyles ? { pendingShadowStyles: [...islandConfig.styles!] } : {}),
      ...(deferScopedElements ? { pendingScopedElementsCheck: true as const } : {}),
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
