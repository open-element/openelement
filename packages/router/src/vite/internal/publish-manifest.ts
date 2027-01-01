import { createHash } from 'node:crypto';
import process from 'node:process';
import {
  closeSync,
  constants,
  ftruncateSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, normalize, relative, resolve } from 'pathe';
import { hasControlCharacter } from '../../internal/control-characters.ts';
import { deploymentBasePath } from '../../internal/deployment-base.ts';
import {
  DEFAULT_OUT_DIR,
  publicOutputDir,
  SPECULATION_FILES,
  SPECULATION_HEADERS,
} from './paths.ts';
import { previousOutputFile, rememberPublishOutput } from './publish-invocation.ts';
import { cacheControlFor, REVALIDATE_CACHE_CONTROL } from './static-cache.ts';
import {
  openCanonicalRegularFile,
  readCanonicalRegularFile,
  writeBuildOutputFile,
} from './build-output-path.ts';

const MANIFEST_FILE = 'publish-manifest.json';

/** Only the current, owner-stamped public snapshot can admit a deployment. */
export const PUBLISH_MANIFEST_VERSION = 3;

/**
 * Internal pipeline signal: the current production build is NOT its pipeline's
 * final producer. The build writes the isolated public tree and an INCOMPLETE
 * record (consumers refuse it); a later producer phase re-seals the complete
 * record. Set by the CLI that the owning pipeline invokes (the Site build's
 * Router step) and read by the Router build's finalize; never set by an
 * application build, whose single build is the whole pipeline.
 */
export const PUBLISH_PARTIAL_ENV_KEY = 'OPEN_ELEMENT_PUBLISH_PARTIAL';

/** True when the running build must stage an incomplete record. */
export function publishesPartialRecord(): boolean {
  return process.env[PUBLISH_PARTIAL_ENV_KEY] === '1';
}

interface PublishFile {
  path: string;
  size: number;
  sha256: string;
  cacheControl: string;
}

/**
 * The record's completeness stamp. `true` means the pipeline that owns the
 * output has finished producing it — only this state is publishable. `false`
 * is an intermediate snapshot of a pipeline that runs further producers: it
 * describes a verified subset of the eventual public set, and every consumer
 * (`oe start`, `oe publish --check`, host packaging) refuses it.
 */
interface PublishManifestRecord {
  version: number;
  complete: boolean;
  owner: string;
  /**
   * Normalized deployment base (`/sub`, never `/sub/` or `/`), present only
   * when the build was configured under a non-root base. `oe start`/preview
   * use it to map public request paths onto the base-less public output tree.
   */
  base?: string;
  /**
   * Whether the build-time resolved `middleware.corsOrigin` was configured.
   * `oe start` reads this recorded fact instead of loading the project's Vite
   * config in production. Legacy v3 records written before this field existed
   * omit it; verification preserves the omission.
   */
  corsOriginConfigured?: boolean;
  files: PublishFile[];
}

export type PublicFiles = ReadonlyMap<string, PublishFile>;

export function publicFileDigest(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function isReservedPublicPath(path: string): boolean {
  const lower = path.toLowerCase();
  return ['server', '.openelement', 'client/.vite', MANIFEST_FILE].some(
    (reserved) => lower === reserved || lower.startsWith(reserved + '/'),
  );
}

/** Resolve authored Vite public files while preserving the reserved output namespaces. */
export function authoredPublicPaths(dir: string): string[] {
  return publicTreePaths(dir).filter((path) => !isReservedPublicPath(path));
}

/** Read the declared file tree of a public producer (Vite publicDir or Pagefind). */
export function publicTreePaths(root: string): string[] {
  if (!lstatSync(root).isDirectory()) throw new Error(`Expected a directory at ${root}`);
  const files: string[] = [];
  function visit(relativeDir: string): void {
    for (const entry of readdirSync(join(root, relativeDir), { withFileTypes: true })) {
      const path = relativeDir === '' ? entry.name : `${relativeDir}/${entry.name}`;
      if (entry.name.includes('\\') || hasControlCharacter(entry.name)) {
        throw new Error(`Invalid public file name ${JSON.stringify(path)}`);
      }
      if (entry.isDirectory()) {
        visit(path);
      } else if (entry.isFile()) {
        files.push(path);
      } else {
        throw new Error(`Public output requires regular files and directories at ${path}`);
      }
    }
  }
  visit('');
  return files.sort();
}

function readPublishFile(
  root: string,
  path: string,
  stable?: ReadonlySet<string>,
): { entry: PublishFile; bytes: Buffer; mode: number } {
  const file = resolve(root, path);
  if (
    normalize(path) !== path ||
    relative(root, file) !== path ||
    path === '..' ||
    path.startsWith('../') ||
    path.includes('\\') ||
    hasControlCharacter(path) ||
    isReservedPublicPath(path)
  ) {
    throw new Error(`Invalid public output path ${JSON.stringify(path)}`);
  }
  const { bytes, mode } = readCanonicalRegularFile(
    file,
    `Public output requires a canonical regular file at ${path}`,
  );
  return {
    entry: {
      path,
      size: bytes.length,
      sha256: publicFileDigest(bytes),
      cacheControl: stable?.has(path) ? REVALIDATE_CACHE_CONTROL : cacheControlFor(path),
    },
    bytes,
    mode,
  };
}

// A recorded policy may only narrow caching. Never promote a stable path
// to immutable based on the manifest or a producer's assertion.
function revalidated(files: Iterable<PublishFile>): Set<string> {
  const paths = new Set<string>();
  for (const file of files)
    if (file.cacheControl === REVALIDATE_CACHE_CONTROL) paths.add(file.path);
  return paths;
}

function inventory(root: string, stable: ReadonlySet<string>): PublishFile[] {
  const paths = publicTreePaths(root);
  const canonicalRoot = normalize(realpathSync(root));
  return paths.map((path) => readPublishFile(canonicalRoot, path, stable).entry);
}

function serialize(
  complete: boolean,
  files: readonly PublishFile[],
  owner: string,
  base?: string,
  corsOriginConfigured?: boolean,
): string {
  const record: PublishManifestRecord = {
    version: PUBLISH_MANIFEST_VERSION,
    complete,
    owner,
    ...(base ? { base } : {}),
    ...(corsOriginConfigured === undefined ? {} : { corsOriginConfigured }),
    files: [...files],
  };
  return `${JSON.stringify(record, null, 2)}\n`;
}

/** The file inventory alone, for the packaging comparison that ignores stamps. */
function serializeFiles(files: readonly PublishFile[]): string {
  return JSON.stringify([...files], null, 2);
}

/**
 * Parse the record and verify its version + completeness stamps before its
 * bytes are trusted as this pipeline's record. Throws on non-JSON or any
 * unsupported version or shape. The caller wraps the verification diagnostic.
 */
function parsePublishManifest(text: string, manifestPath: string): PublishManifestRecord {
  let record: unknown;
  try {
    record = JSON.parse(text);
  } catch (cause) {
    throw new Error(`Expected a JSON record at ${manifestPath}`, {
      cause: cause instanceof Error ? cause : undefined,
    });
  }
  const version =
    typeof record === 'object' && record !== null
      ? (record as { version?: unknown }).version
      : undefined;
  if (version !== PUBLISH_MANIFEST_VERSION) {
    throw new Error(
      `Expected a version ${PUBLISH_MANIFEST_VERSION} publish manifest, ` +
        `got version ${JSON.stringify(version)} at ${manifestPath}; run \`oe build\` again`,
    );
  }
  const complete =
    typeof record === 'object' && record !== null
      ? (record as { complete?: unknown }).complete
      : undefined;
  if (typeof complete !== 'boolean') {
    throw new Error(
      `Expected the version ${version} publish manifest to carry its boolean ` +
        `\`complete\` stamp at ${manifestPath}; run \`oe build\` again`,
    );
  }
  const manifest = record as PublishManifestRecord;
  if (!Array.isArray(manifest.files)) throw new Error('Expected a publish manifest file list');
  if (typeof manifest.owner !== 'string' || !/^[a-f0-9]{64}$/.test(manifest.owner)) {
    throw new Error('Invalid publish manifest owner stamp');
  }
  if (
    manifest.base !== undefined &&
    (typeof manifest.base !== 'string' ||
      !manifest.base.startsWith('/') ||
      deploymentBasePath(manifest.base) !== manifest.base)
  ) {
    throw new Error('Invalid publish manifest deployment base');
  }
  if (
    manifest.corsOriginConfigured !== undefined &&
    typeof manifest.corsOriginConfigured !== 'boolean'
  ) {
    throw new Error('Invalid publish manifest corsOriginConfigured flag');
  }
  return manifest;
}

/** Equivalent project/output layouts retain identical manifest bytes across checkouts. */
function publishOwner(outputDir: string, project: string): string {
  return publicFileDigest(Buffer.from(relative(outputDir, project)));
}

function stagedPublishOwner(manifest: string): string | undefined {
  try {
    const { bytes } = readCanonicalRegularFile(manifest, 'Expected a regular manifest file');
    const record = parsePublishManifest(bytes.toString('utf8'), manifest);
    if (!record.complete) return record.owner;
  } catch {
    // A missing or invalid prior record cannot contribute ownership metadata.
  }
  return undefined;
}

/**
 * The one owner of the publish record's LIFECYCLE (not only of writing it):
 *
 * - {@linkcode invalidatePublishOutput} drops the previous record when a
 *   pipeline starts replacing the output it describes, so no consumer can
 *   verify (and publish) a snapshot the running build is invalidating.
 * - {@linkcode writePublishOutput} is the one writer. A pipeline's FINAL
 *   producer seals `complete: true`; a phase that leaves later producers
 *   behind it seals `complete: false` ({@linkcode publishesPartialRecord}).
 *   The site build uses this same function to seal the manifest again
 *   after its final producer emits the sitemap.
 * - {@linkcode checkPublishOutput} is every consumer's one verifier: a
 *   missing, foreign, malformed, mismatched or INCOMPLETE record fails closed.
 *   Only the producer that extends a staged record may read it
 *   (`allowIncomplete`), because it is the phase that turns the subset into
 *   the complete set.
 */
export function writePublishOutput(
  outDir: string,
  publicPaths: Iterable<string>,
  options: {
    stable?: ReadonlySet<string>;
    complete?: boolean;
    invokingProject?: string;
    rememberOutput?: boolean;
    /** Build-time Vite base; normalized and recorded only when non-root. */
    base?: string;
    /** Whether build-time `middleware.corsOrigin` was configured. */
    corsOriginConfigured?: boolean;
  } = {},
): void {
  const complete = options.complete ?? true;
  const base = deploymentBasePath(options.base);
  const corsOriginConfigured = options.corsOriginConfigured ?? false;
  const sourcePath = resolve(outDir);
  if (!lstatSync(sourcePath).isDirectory()) throw new Error(`Expected a directory at ${outDir}`);
  const source = normalize(realpathSync(sourcePath));
  const publicDir = publicOutputDir(outDir);
  const manifest = join(source, MANIFEST_FILE);
  const project =
    options.invokingProject === undefined
      ? undefined
      : normalize(realpathSync(options.invokingProject));
  // A standalone writer owns only its output. Pipeline finalizers retain the producer's stamp.
  const owner =
    project === undefined
      ? ((complete ? stagedPublishOwner(manifest) : undefined) ?? publishOwner(source, source))
      : publishOwner(source, project);
  // The manifest is the last write. During replacement there is no admission
  // record for a partially copied public directory.
  rmSync(manifest, { force: true });
  const stage = mkdtempSync(`${publicDir}-stage-`);
  try {
    const files = Array.from(new Set(publicPaths))
      .toSorted()
      .map((path) => {
        const { entry, bytes, mode } = readPublishFile(source, path, options.stable);
        const target = join(stage, entry.path);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, bytes, { flag: 'wx', mode });
        return entry;
      });
    const expected = serialize(complete, files, owner, base, corsOriginConfigured);
    if (
      serialize(
        complete,
        inventory(stage, revalidated(files)),
        owner,
        base,
        corsOriginConfigured,
      ) !== expected
    ) {
      throw new Error('The public files changed while staging the build output');
    }
    rmSync(publicDir, { recursive: true, force: true });
    renameSync(stage, publicDir);
    const fd = openSync(manifest, 'wx');
    try {
      writeFileSync(fd, expected);
      if (project !== undefined && options.rememberOutput === true) {
        rememberPublishOutput(project, source);
      }
    } catch (error) {
      ftruncateSync(fd, 0);
      throw error;
    } finally {
      closeSync(fd);
    }
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

function revokeOwnedRecord(outDir: string, project: string): void {
  const manifest = join(outDir, MANIFEST_FILE);
  try {
    if (normalize(realpathSync(manifest)) !== manifest) return;
    const { fd, opened } = openCanonicalRegularFile(manifest, constants.O_RDWR);
    try {
      if (opened.nlink !== 1n) return;
      let record: PublishManifestRecord;
      try {
        record = parsePublishManifest(readFileSync(fd, 'utf8'), manifest);
      } catch {
        // An unreadable, pending or invalid record cannot admit a deployment.
        return;
      }
      if (record.complete && record.owner === publishOwner(outDir, project)) {
        // Revoke the opened record even if another build has replaced its path.
        // A newer generation at that path is untouched.
        ftruncateSync(fd, 0);
      }
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

/** A location hint. The manifest itself must still prove invocation ownership. */
function previousPublishOutput(project: string): string | undefined {
  try {
    const { bytes } = readCanonicalRegularFile(
      previousOutputFile(project),
      'Expected a regular publish output locator',
    );
    const directory: unknown = JSON.parse(bytes.toString('utf8'));
    return typeof directory === 'string' ? resolve(project, directory) : undefined;
  } catch {
    return undefined;
  }
}

/** Revoke the last CLI invocation's complete record before its config can fail. */
export function revokePreviousPublishOutput(invokingProject: string): void {
  const project = normalize(realpathSync(invokingProject));
  const previous = previousPublishOutput(project);
  const defaultDir = join(project, DEFAULT_OUT_DIR);
  if (previous !== undefined && previous !== defaultDir) revokeOwnedRecord(previous, project);
  revokeOwnedRecord(defaultDir, project);
}

/**
 * Drop the publish record BEFORE a pipeline replaces the output it describes.
 *
 * The record is the admission boundary: while it is absent, `oe start`,
 * `oe publish --check` and host packaging fail closed (`Run \`oe build\`
 * first.`) instead of verifying — and shipping — the PREVIOUS build's public
 * snapshot while the running build has already rewritten parts of the output
 * tree, or after it failed half-way.
 *
 * Returns whether a record was removed (a first build has none). Never throws
 * when the output directory does not exist yet; invalidation never needs to
 * read the record it drops (a symlink at that path is removed, not followed),
 * so a corrupt record cannot keep itself publishable.
 */
export function invalidatePublishOutput(outDir: string): boolean {
  const manifest = join(resolve(outDir), MANIFEST_FILE);
  try {
    lstatSync(manifest);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
  rmSync(manifest, { force: true });
  return true;
}

/**
 * Recompute the exact public set and compare it with the build's record.
 *
 * Every consumer takes the strict form: an incomplete record (a pipeline that
 * still has producers to run) is refused exactly like an absent or mismatched
 * one. `allowIncomplete` exists only for the producer phase that extends the
 * staged subset into the complete set — the staged record is then verified
 * against the staged tree, so the extension starts from bytes the record
 * attested, never from an unverified directory.
 */
export function checkPublishOutput(
  outDir: string,
  options: { allowIncomplete?: boolean | 'only' } = {},
): { root: string; files: PublicFiles; base?: string; corsOriginConfigured?: boolean } {
  const root = publicOutputDir(outDir);
  const manifest = join(outDir, MANIFEST_FILE);
  try {
    const canonicalManifest = join(normalize(realpathSync(outDir)), MANIFEST_FILE);
    const { bytes } = readCanonicalRegularFile(
      canonicalManifest,
      'Expected a regular manifest file',
    );
    const text = bytes.toString('utf8');
    // The version and completeness stamps are verified before the
    // inventory/bytes comparison so a foreign format or an intermediate
    // snapshot is refused by name, not as an unexplained mismatch; both legs
    // fail closed.
    const record = parsePublishManifest(text, canonicalManifest);
    if (record.complete && options.allowIncomplete === 'only')
      throw new Error('Expected a partial build. Run oe build --publish-partial first.');
    if (!record.complete && !options.allowIncomplete) {
      throw new Error(
        'The publish record is an INTERMEDIATE snapshot: the pipeline that owns this output ' +
          'still has producers to run, so the public set is not final and must not be ' +
          'published. Finish the pipeline (for the Site: the full site build, whose final ' +
          'sitemap/robots producer re-seals the record) and verify again.',
      );
    }
    const files = inventory(root, revalidated(record.files));
    if (
      serialize(record.complete, files, record.owner, record.base, record.corsOriginConfigured) !==
      text
    ) {
      throw new Error('Manifest differs from public output');
    }
    return {
      root,
      files: new Map(files.map((file) => [file.path, file])),
      ...(record.base ? { base: record.base } : {}),
      ...(record.corsOriginConfigured === undefined
        ? {}
        : { corsOriginConfigured: record.corsOriginConfigured }),
    };
  } catch (cause) {
    throw new Error(`Cannot verify ${manifest} against ${root}. Run \x60oe build\x60 first.`, {
      cause,
    });
  }
}

/** Compare the bytes a host packaged with the build's verified public file set. */
export function checkPackagedPublicFiles(
  root: string,
  publicFiles: PublicFiles,
  emptyHostControlFile?: string,
): void {
  const actual = inventory(root, revalidated(publicFiles.values())).filter(
    (file) => file.path !== emptyHostControlFile || file.size !== 0 || publicFiles.has(file.path),
  );
  if (serializeFiles(actual) !== serializeFiles([...publicFiles.values()])) {
    throw new Error(`Packaged public files in ${root} differ from the verified build manifest`);
  }
}

/**
 * Finish an exclusive `oe build --publish-partial` pipeline and return its verified public root.
 * The synchronous producer returns individual extra files relative to the output directory.
 */
export function finalizeStaticOutput(
  outDir: string,
  produce: (files: ReadonlyMap<string, { readonly cacheControl: string }>) => readonly string[],
): string {
  const { files, base, corsOriginConfigured } = checkPublishOutput(outDir, {
    allowIncomplete: 'only',
  });
  const paths = [...files.keys()];
  // A second producer can replace the host file with its cache policy.
  // Compose only the exact Router fragment verified in the partial snapshot.
  const [rules, headers] = SPECULATION_FILES;
  const stagedRules =
    files.get(headers)?.sha256 === publicFileDigest(Buffer.from(SPECULATION_HEADERS))
      ? files.get(rules)?.sha256
      : undefined;
  const additions = produce(files);
  if (stagedRules) {
    const source = normalize(realpathSync(outDir));
    if (readPublishFile(source, rules).entry.sha256 !== stagedRules)
      throw Error('Generated speculation rules changed');
    const text = readPublishFile(source, headers).bytes.toString('utf8');
    if (text !== SPECULATION_HEADERS) {
      if (
        !additions.includes(headers) ||
        /^\s*Speculation-Rules\s*:|^\/speculation-rules\.json\s*$/im.test(text)
      )
        throw Error('Conflicting speculation headers');
      if (
        text.split('\n').filter((line) => /^(?:https?:\/\/|\/)/i.test(line.trimStart())).length +
          2 >
        100
      )
        throw Error('Speculation rules exceed Pages header limit');
      writeBuildOutputFile(source, headers, text.trimEnd() + '\n' + SPECULATION_HEADERS);
    }
  }
  writePublishOutput(outDir, [...paths, ...additions], {
    stable: new Set([...revalidated(files.values()), ...additions]),
    ...(base ? { base } : {}),
    ...(corsOriginConfigured === undefined ? {} : { corsOriginConfigured }),
  });
  return checkPublishOutput(outDir).root;
}
