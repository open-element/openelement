// The Router accepts both file and directory URLs for a generated article.
export function cleanPath(path: string) {
  return path.replace(/\/index\.html$/, '/').replace(/\.html$/, '');
}

export function checkBase(base: string) {
  if (!/^\/(?:[\w-]+\/)*$/.test(base)) throw Error('Oros: expected a root-relative base directory');
}
