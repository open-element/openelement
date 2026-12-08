/**
 * The ONE reader of the npm-tarball family: minimal deterministic tar.gz
 * inspection, extraction and member hashing.
 *
 * The candidate validator and the release gates must prove the shipped
 * bytes, not a stored hash string or a second engine's answer: this module
 * reads the final `.tgz` archives, checks archive path safety, and reads
 * `package/package.json` to bind each archive to its package name and
 * candidate version. The archives are produced by the repository's own
 * deterministic writer (ustar members, gzip), so a small standards-only
 * reader is sufficient — no new dependency.
 *
 * Responsibilities and boundary:
 * - READ (parseTar/parseTarGz): the archive bytes -> members, with the
 *   safety rule (no absolute paths, `..` segments, empty segments, `\\`).
 * - EXTRACT (extractTarGz): the same members materialized under a caller's
 *   root, for consumers that need files on disk (publint/attw scans, running
 *   the packed Create CLI). No RELEASE GATE may spawn the platform `tar` for
 *   a `.tgz` again — one engine answers what a shipped tarball contains.
 *   Test/fixture harnesses that unpack a LOCALLY produced tarball are outside
 *   the release-gate family; the S4-09 guard's explicit allowlist names them
 *   (and every non-`.tgz` tar family), so a new reader cannot appear
 *   silently.
 * - HASH (tarGzFileManifest): member path -> sha256, for archive-proof
 *   comparisons against the verified tree.
 *
 * The separate untrusted `.tar.zst` evidence archive is a DIFFERENT archive
 * family (zstd, externally produced, listing-before-extraction safety
 * policy) and is read only by `tools/release/verify-evidence-archive-members.ts`.
 */

import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export interface TarEntry {
  path: string;
  type: 'file' | 'directory' | 'other';
  size: number;
  data: Uint8Array;
}

const BLOCK = 512;

function unsafePath(path: string): boolean {
  return (
    path === '' ||
    path.startsWith('/') ||
    path.includes('\\') ||
    path.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')
  );
}

function octal(bytes: Uint8Array): number {
  const text = new TextDecoder().decode(bytes).replace(/\0.*$/su, '').trim();
  return text === '' ? 0 : Number.parseInt(text, 8);
}

/** Parse the members of an (uncompressed) ustar archive. */
export function parseTar(archive: Uint8Array): TarEntry[] {
  const decoder = new TextDecoder();
  const entries: TarEntry[] = [];
  let offset = 0;
  while (offset + BLOCK <= archive.length) {
    const header = archive.subarray(offset, offset + BLOCK);
    if (header.every((byte) => byte === 0)) break;
    const name = decoder.decode(header.subarray(0, 100)).replace(/\0.*$/su, '');
    const prefix = decoder.decode(header.subarray(345, 500)).replace(/\0.*$/su, '');
    const path = prefix ? `${prefix}/${name}` : name;
    const size = octal(header.subarray(124, 136));
    const typeflag = String.fromCharCode(header[156]);
    if (unsafePath(path)) {
      throw new Error(`unsafe archive path: ${JSON.stringify(path)}`);
    }
    entries.push({
      path,
      type:
        typeflag === '0' || typeflag === '\0' ? 'file' : typeflag === '5' ? 'directory' : 'other',
      size,
      data: archive.subarray(offset + BLOCK, offset + BLOCK + size),
    });
    offset += BLOCK + size + (size % BLOCK === 0 ? 0 : BLOCK - (size % BLOCK));
  }
  return entries;
}

/** Gunzip (Web Standard) and parse a `.tgz`. */
export async function parseTarGz(bytes: Uint8Array): Promise<TarEntry[]> {
  const stream = new Blob([bytes as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'));
  const raw = new Uint8Array(await new Response(stream).arrayBuffer());
  return parseTar(raw);
}

/**
 * Materialize the file members of a `.tgz` under `targetDir` (archive paths
 * become target-relative paths). This is the ONE write-side entry of the
 * npm-tarball reader: consumers that need the bytes on disk (publint/attw
 * scans, running the packed Create CLI) must not spawn the platform `tar`
 * again — `parseTar` already refuses absolute paths, `..` segments, empty
 * segments and backslashes, so the extraction root cannot be escaped.
 */
export async function extractTarGz(bytes: Uint8Array, targetDir: string): Promise<string[]> {
  const written: string[] = [];
  for (const entry of await parseTarGz(bytes)) {
    if (entry.type !== 'file') continue;
    const target = join(targetDir, entry.path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, entry.data);
    written.push(entry.path);
  }
  return written;
}

/**
 * Sorted archive-path -> lowercase hex SHA-256 for every file member of a
 * `.tgz`, the reader-side counterpart of the tree hash the release tools
 * compare against (a shipped tarball is proven by its member bytes, never by
 * a second archive engine's extraction).
 */
export async function tarGzFileManifest(bytes: Uint8Array): Promise<Record<string, string>> {
  const manifest: Record<string, string> = {};
  for (const entry of await parseTarGz(bytes)) {
    if (entry.type !== 'file') continue;
    manifest[entry.path] = createHash('sha256').update(entry.data).digest('hex');
  }
  const sorted: Record<string, string> = {};
  for (const path of Object.keys(manifest).sort()) sorted[path] = manifest[path]!;
  return sorted;
}
