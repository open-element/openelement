import path from 'node:path';

/** Return a slash-separated key for a path rooted at `root`, or undefined outside it. */
export function relativePathWithin(
  root: string,
  candidate: string,
  paths: Pick<typeof path, 'isAbsolute' | 'relative' | 'sep'> = path,
): string | undefined {
  const key = paths.relative(root, candidate);
  if (paths.isAbsolute(key) || key === '..' || key.startsWith(`..${paths.sep}`)) {
    return undefined;
  }
  return key.split(paths.sep).join('/');
}
