// The Router accepts both file and directory URLs for a generated article.
export function cleanPath(path) {
  return path.replace(/\/index\.html$/, '/').replace(/\.html$/, '');
}
