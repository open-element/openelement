/**
 * The ONE content-versioned reader of ANCHORED installed package `./manifest`
 * modules (audit RK-08).
 *
 * Node's ESM loader caches a module by URL for the whole process. Every channel
 * that reads a package manifest — the recipe-graph scan and the package-
 * admission derivation are the two dev channels — must therefore apply the
 * SAME cache-busting policy, or one channel sees an edited manifest while the
 * other keeps validating the bytes it first imported. Before this module the
 * recipe scan passed its own `?open-element-scan=` token while the admission
 * derivation passed nothing, so an edited workspace-linked manifest reached
 * the recipe facts but never the admitted set (and the restart gate, comparing
 * two stale objects, never restarted).
 *
 * The policy this module owns is the manifest FILE's content version:
 *
 * - a successful import is cached under the version of the bytes it imported;
 * - an unchanged file answers from that cache (no second import, no second
 *   evaluation — re-scans of an unchanged tree stay cheap);
 * - an edited file has a different version, so it imports through a different
 *   URL and both channels observe the new bytes;
 * - a failed import is never retained by this map: the entry is dropped. Node
 *   itself caches a REJECTED module record per URL, so an UNCHANGED manifest
 *   replays that rejection; a repaired manifest file is a new content version
 *   and therefore a new URL, and recovers on the next scan. A failure raised
 *   by one of the manifest's own imports is cached by Node at the DEPENDENCY's
 *   URL, which this reader cannot version: repairing that dependency needs a
 *   dev-server restart (the transitive-dependency boundary below);
 *
 * There is no per-caller mode for an ANCHORED read: every anchored manifest
 * read in the router build goes through this policy, so a channel can no
 * longer forget to cache-bust while another remembers. The loader's last-resort
 * legacy bare-specifier fallback (`packages/router/src/vite/internal/ssg/
 * package-manifest-scan.ts`) reaches no readable file to hash and therefore
 * versions by the imported value's own digest; it is the only manifest read
 * outside this reader. A re-read costs one byte read per manifest per scan (the
 * content hash); an unchanged file then answers from the cache, and a dev
 * rescan re-reads exactly the manifests an edit moved.
 *
 * The version is also the restart gate's content fact: `PackageManifestLoad`
 * carries it and the admission publishes the admission-set digest built from
 * it, so "the manifest bytes moved" is decided on content rather than on the
 * identity of whichever object a consumer happened to hold.
 *
 * A manifest module's own imported dependencies are NOT part of its version:
 * the version is the manifest file's bytes, exactly the file the scan reads.
 * Editing a transitive helper of a manifest needs a restart; that is the
 * pre-existing scope of this channel and is documented, never silent.
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** One manifest module as imported, with the content version it was read at. */
export interface ManifestModuleLoad {
  /** The imported module namespace (the package's `./manifest` module). */
  readonly module: Record<string, unknown>;
  /**
   * The manifest file's content version: a SHA-256 slice of its bytes, or a
   * per-attempt `unreadable-<timestamp>-<ordinal>` token when this host cannot
   * read the file (the import still runs; the token never matches a previous
   * scan, so an unreadable file is never taken for an unchanged one).
   */
  readonly version: string;
}

/** The cache-busting query the manifest channel has always used. */
const SCAN_TOKEN_PARAM = 'open-element-scan';

/** The version length: a content address, never a security boundary. */
const VERSION_SLICE = 16;

/** One imported manifest module, keyed by the absolute file it was read from. */
interface CachedManifestModule {
  readonly version: string;
  readonly module: Promise<Record<string, unknown>>;
}

const manifestModules = new Map<string, CachedManifestModule>();

/** Token ordinal for hosts that cannot read the manifest's bytes. */
let unreadableOrdinal = 0;

/**
 * The content version of one manifest file: SHA-256 of its current bytes.
 * `undefined` means this host cannot read the file (the import may still
 * succeed through the loader's own resolution, so the caller keeps going).
 */
export function manifestFileVersion(file: string): string | undefined {
  try {
    return createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, VERSION_SLICE);
  } catch {
    return undefined;
  }
}

/**
 * The content version of one already-imported manifest value — the fallback
 * for a load that reached no readable file (the legacy bare-specifier
 * resolution). Byte edits that do not change the exported value are invisible
 * to this form by construction; the anchored paths (every workspace-linked
 * package) always use the file version above.
 */
export function manifestValueVersion(value: unknown): string {
  try {
    return createHash('sha256')
      .update(JSON.stringify(value) ?? 'undefined')
      .digest('hex')
      .slice(0, VERSION_SLICE);
  } catch {
    return 'unversioned';
  }
}

/**
 * Import ONE anchored package manifest module through the shared cache-busting
 * policy.
 *
 * The module is imported by its absolute file URL (never a package specifier),
 * so the package's `exports` conditions cannot change which bytes this channel
 * reads. Every ANCHORED manifest read in the router build goes through this
 * function; the loader's legacy bare-specifier fallback is the one read with no
 * file to version (see the module header).
 */
export async function importManifestModule(file: string): Promise<ManifestModuleLoad> {
  const version = manifestFileVersion(file);
  if (version !== undefined) {
    const cached = manifestModules.get(file);
    if (cached !== undefined && cached.version === version) {
      return { module: await cached.module, version };
    }
    return loadManifestModule(file, version);
  }
  // Unreadable bytes in a dev host: nothing can prove the content, so every
  // scan gets a fresh URL and the previous attempt's entry is never answered
  // for this shape.
  unreadableOrdinal += 1;
  return loadManifestModule(file, `unreadable-${Date.now()}-${unreadableOrdinal}`);
}

/** Import and cache one manifest module under its content version. */
async function loadManifestModule(file: string, version: string): Promise<ManifestModuleLoad> {
  const url = `${pathToFileURL(file).href}?${SCAN_TOKEN_PARAM}=${encodeURIComponent(version)}`;
  const load = import(/* @vite-ignore */ url) as Promise<Record<string, unknown>>;
  const entry: CachedManifestModule = { version, module: load };
  manifestModules.set(file, entry);
  try {
    return { module: await load, version };
  } catch (error) {
    // Never keep a failure in this map: Node caches a REJECTED module record by
    // URL, so a kept entry would replay it even after the file moved. The next
    // scan compares the file's current bytes — unchanged bytes replay Node's
    // rejection, repaired bytes import a different URL and recover.
    if (manifestModules.get(file) === entry) manifestModules.delete(file);
    throw error;
  }
}
