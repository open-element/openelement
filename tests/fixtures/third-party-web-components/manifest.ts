import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export interface PublicManifestFile {
  readonly path: string;
  readonly size: number;
  readonly sha256: string;
  readonly cacheControl: string;
}

export interface PublicManifest {
  readonly version: 3;
  readonly complete: true;
  readonly owner: string;
  readonly base?: string;
  readonly files: readonly PublicManifestFile[];
}

export interface VerifiedPublishOutput {
  readonly distDir: string;
  readonly publicDir: string;
  readonly manifest: PublicManifest;
}

async function listFiles(root: string, prefix = ''): Promise<string[]> {
  const entries = await readdir(join(root, prefix), { withFileTypes: true }).catch(() => []);
  const out: string[] = [];
  for (const entry of entries) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...(await listFiles(root, relative)));
    else if (entry.isFile()) out.push(relative);
  }
  return out.sort();
}

function safeRelativePath(relative: string): string {
  if (
    relative.length === 0 ||
    relative.startsWith('/') ||
    relative.includes('\\') ||
    relative.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')
  ) {
    throw new Error(`Invalid publish manifest path: ${JSON.stringify(relative)}`);
  }
  return relative;
}

/** Read and verify the clean Beta 4 Router publish record and `dist-public/` tree. */
export async function verifyPublishOutput(distDir: string): Promise<VerifiedPublishOutput> {
  const parsed = JSON.parse(
    await readFile(join(distDir, 'publish-manifest.json'), 'utf8'),
  ) as Record<string, unknown>;
  if (parsed.version !== 3) {
    throw new Error(`Unsupported publish manifest version: ${String(parsed.version)}`);
  }
  if (parsed.complete !== true) throw new Error('Publish manifest is incomplete');
  if (typeof parsed.owner !== 'string' || parsed.owner.length === 0) {
    throw new Error('Publish manifest is missing its owner stamp');
  }
  if (!Array.isArray(parsed.files)) throw new Error('Publish manifest has no files list');
  const files: PublicManifestFile[] = [];
  const seen = new Set<string>();
  for (const raw of parsed.files as Record<string, unknown>[]) {
    const relative = safeRelativePath(String(raw.path));
    if (seen.has(relative)) throw new Error(`Duplicate manifest path: ${relative}`);
    seen.add(relative);
    const size = Number(raw.size);
    const sha256 = String(raw.sha256);
    const cacheControl = String(raw.cacheControl);
    if (!Number.isSafeInteger(size) || size < 0 || !/^[0-9a-f]{64}$/.test(sha256)) {
      throw new Error(`Malformed publish manifest record for ${relative}`);
    }
    files.push({ path: relative, size, sha256, cacheControl });
  }
  const publicDir = join(dirname(distDir), 'dist-public');
  const onDisk = await listFiles(publicDir);
  for (const relative of onDisk) {
    if (!seen.has(relative)) throw new Error(`Unaccounted public file: ${relative}`);
  }
  for (const file of files) {
    const bytes = await readFile(join(publicDir, file.path));
    const digest = createHash('sha256').update(bytes).digest('hex');
    if (bytes.byteLength !== file.size || digest !== file.sha256) {
      throw new Error(`Public file bytes differ from publish manifest: ${file.path}`);
    }
    const info = await stat(join(publicDir, file.path));
    if (!info.isFile()) throw new Error(`Publish manifest path is not a file: ${file.path}`);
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
