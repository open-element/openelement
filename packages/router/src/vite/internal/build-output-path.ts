import {
  type BigIntStats,
  closeSync,
  constants,
  fstatSync,
  ftruncateSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, normalize, resolve } from 'pathe';
const NO_LINK_FILE_FLAGS = (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);

function pathType(path: string) {
  try {
    return lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

function checkOutputPath(root: string, name: string, kind: 'file' | 'directory'): string {
  if (
    name === '' ||
    name === '.' ||
    isAbsolute(name) ||
    name.includes('\\') ||
    name.split('/').includes('..') ||
    normalize(name) !== name
  ) {
    throw new Error(`Invalid build output path ${JSON.stringify(name)}`);
  }
  let target = root;
  const parts = name.split('/');
  for (const [index, part] of parts.entries()) {
    target = join(target, part);
    const type = pathType(target);
    const directory = index < parts.length - 1 || kind === 'directory';
    if (type && !(directory ? type.isDirectory() : type.isFile())) {
      throw new Error(
        `Expected a regular build output ${directory ? 'directory' : 'file'} at ${target}`,
      );
    }
  }
  return target;
}

/** Check each path component while sharing the canonical root across an inventory. */
export function buildOutputPathResolver(
  outputDir: string,
): (name: string, kind?: 'file' | 'directory') => string {
  const root = resolve(outputDir);
  const rootType = pathType(root);
  if (rootType && !rootType.isDirectory()) {
    throw new Error(`Expected a build output directory at ${root}`);
  }
  // Ancestors of the configured root may use an OS or project alias.
  const canonicalRoot = rootType ? normalize(realpathSync(root)) : root;
  return (name: string, kind: 'file' | 'directory' = 'file') =>
    checkOutputPath(canonicalRoot, name, kind);
}

export function resolveBuildOutputPath(
  outputDir: string,
  name: string,
  kind: 'file' | 'directory' = 'file',
): string {
  return buildOutputPathResolver(outputDir)(name, kind);
}

/** Create a new artifact or rewrite an existing regular file below the output root. */
export function writeBuildOutputFile(
  outputDir: string,
  name: string,
  content: string | Uint8Array,
): void {
  const target = resolveBuildOutputPath(outputDir, name);
  if (pathType(target)) {
    rewriteCanonicalRegularFile(target, content);
    return;
  }
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(resolveBuildOutputPath(outputDir, name), content, { flag: 'wx' });
}

export function openCanonicalRegularFile(
  file: string,
  access: number,
): { fd: number; opened: BigIntStats } {
  const fd = openSync(file, access | NO_LINK_FILE_FLAGS);
  try {
    const opened = fstatSync(fd, { bigint: true });
    if (!opened.isFile()) throw new Error('Expected a regular file descriptor');
    // O_NOFOLLOW covers the leaf when available. Check canonical ancestry
    // and match the path to the descriptor before reading any bytes. The build
    // and host must keep the parent directories under their own control.
    const canonical = normalize(realpathSync(file));
    const current = lstatSync(file, { bigint: true });
    if (
      canonical !== file ||
      !current.isFile() ||
      current.dev !== opened.dev ||
      current.ino !== opened.ino
    ) {
      throw new Error('The path does not identify the opened file');
    }
    return { fd, opened };
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}

/** Read the verified file descriptor without reopening its pathname. */
export function readCanonicalRegularFile(
  file: string,
  diagnostic: string,
): { bytes: Buffer; mode: number } {
  try {
    const { fd, opened } = openCanonicalRegularFile(file, constants.O_RDONLY);
    try {
      return { bytes: readFileSync(fd), mode: Number(opened.mode & 0o777n) };
    } finally {
      closeSync(fd);
    }
  } catch (cause) {
    throw new Error(diagnostic, { cause });
  }
}

/** Rewrite the verified descriptor only when the output is its sole link. */
export function rewriteCanonicalRegularFile(file: string, content: string | Uint8Array): void {
  const { fd, opened } = openCanonicalRegularFile(file, constants.O_WRONLY);
  try {
    if (opened.nlink !== 1n)
      throw new Error(`Cannot rewrite a hard-linked build output at ${file}`);
    writeFileSync(fd, content);
    ftruncateSync(
      fd,
      typeof content === 'string' ? Buffer.byteLength(content) : content.byteLength,
    );
  } finally {
    closeSync(fd);
  }
}
