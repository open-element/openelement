import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

/** One file record in the clean Beta 4 `dist/publish-manifest.json`. */
export interface PublishManifestFile {
  readonly path: string;
  readonly size: number;
  readonly sha256: string;
  readonly cacheControl: string;
}

/** Clean Beta 4 public publish record written beside `dist-public/`. */
export interface PublishManifest {
  readonly version: 3;
  readonly complete: true;
  readonly owner: string;
  readonly base?: string;
  readonly files: readonly PublishManifestFile[];
}

const IMMUTABLE_PUBLIC_RE = /^(?:client\/)?assets\/.*-[A-Za-z0-9_-]{6,}\.[a-z0-9]+$/i;

function expectedCacheControl(relative: string): string {
  return IMMUTABLE_PUBLIC_RE.test(relative) ? 'public, max-age=31536000, immutable' : 'no-cache';
}

function safeRelativePath(relative: string): string {
  if (
    typeof relative !== 'string' ||
    relative.length === 0 ||
    relative.startsWith('/') ||
    relative.includes('\\') ||
    relative.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')
  ) {
    throw new Error(`Invalid publish manifest path: ${JSON.stringify(relative)}`);
  }
  return relative;
}

function listFiles(root: string, prefix = ''): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(path.join(root, prefix), { withFileTypes: true })) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...listFiles(root, relative));
    else if (entry.isFile()) out.push(relative);
  }
  return out.sort();
}

function digestFile(file: string): { size: number; sha256: string } {
  const bytes = readFileSync(file);
  return {
    size: bytes.byteLength,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}

/** Read and verify the complete Router publish record and its `dist-public/` tree. */
export function verifyPublishOutput(distDir: string): {
  readonly distDir: string;
  readonly publicDir: string;
  readonly manifest: PublishManifest;
} {
  const manifestPath = path.join(distDir, 'publish-manifest.json');
  const parsed = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
  if (parsed.version !== 3) {
    throw new Error(`Unsupported publish manifest version: ${String(parsed.version)}`);
  }
  if (parsed.complete !== true) {
    throw new Error('Publish manifest is incomplete');
  }
  if (typeof parsed.owner !== 'string' || parsed.owner.length === 0) {
    throw new Error('Publish manifest is missing its owner stamp');
  }
  if (!Array.isArray(parsed.files)) {
    throw new Error('Publish manifest has no files list');
  }
  const seen = new Set<string>();
  const files: PublishManifestFile[] = [];
  for (const entry of parsed.files as Record<string, unknown>[]) {
    const relative = safeRelativePath(String(entry.path));
    if (seen.has(relative)) {
      throw new Error(`Publish manifest lists ${relative} more than once`);
    }
    seen.add(relative);
    const size = Number(entry.size);
    const sha256 = String(entry.sha256);
    const cacheControl = String(entry.cacheControl);
    if (!Number.isSafeInteger(size) || size < 0 || !/^[0-9a-f]{64}$/.test(sha256)) {
      throw new Error(`Publish manifest record for ${relative} is malformed`);
    }
    if (cacheControl !== expectedCacheControl(relative)) {
      throw new Error(
        `Publish manifest cache policy for ${relative} is ${JSON.stringify(cacheControl)}, expected ${JSON.stringify(expectedCacheControl(relative))}`,
      );
    }
    files.push({ path: relative, size, sha256, cacheControl });
  }
  const publicDir = path.join(path.dirname(distDir), 'dist-public');
  const onDisk = listFiles(publicDir);
  for (const relative of onDisk) {
    if (!seen.has(relative)) {
      throw new Error(`Public output contains unaccounted file: ${relative}`);
    }
  }
  for (const file of files) {
    const absolute = path.join(publicDir, file.path);
    let stats;
    try {
      stats = statSync(absolute);
    } catch {
      throw new Error(`Publish manifest names missing public file: ${file.path}`);
    }
    if (!stats.isFile()) throw new Error(`Publish manifest path is not a file: ${file.path}`);
    const digest = digestFile(absolute);
    if (digest.size !== file.size || digest.sha256 !== file.sha256) {
      throw new Error(`Public file bytes differ from the publish manifest: ${file.path}`);
    }
  }
  return {
    distDir,
    publicDir,
    manifest: {
      version: 3,
      complete: true,
      owner: parsed.owner,
      ...(typeof parsed.base === 'string' ? { base: parsed.base } : {}),
      files,
    },
  };
}

/**
 * Verify a packaged Nitro public directory against the Router publish record.
 * Workers packaging adds `_headers`; nothing else may appear outside the record.
 */
export function verifyPackagedPublicFiles(
  publicDir: string,
  expected: readonly PublishManifestFile[],
  allowedExtra: readonly string[] = [],
): void {
  const allowed = new Set(allowedExtra.map(safeRelativePath));
  const onDisk = listFiles(publicDir);
  const expectedByPath = new Map(expected.map((file) => [file.path, file]));
  for (const relative of onDisk) {
    if (!expectedByPath.has(relative) && !allowed.has(relative)) {
      throw new Error(`Packaged public directory contains unaccounted file: ${relative}`);
    }
  }
  for (const file of expected) {
    const absolute = path.join(publicDir, safeRelativePath(file.path));
    let stats;
    try {
      stats = statSync(absolute);
    } catch {
      throw new Error(`Packaged public directory is missing: ${file.path}`);
    }
    if (!stats.isFile()) throw new Error(`Packaged public path is not a file: ${file.path}`);
    const digest = digestFile(absolute);
    if (digest.size !== file.size || digest.sha256 !== file.sha256) {
      throw new Error(`Packaged public file differs from the publish manifest: ${file.path}`);
    }
  }
}
