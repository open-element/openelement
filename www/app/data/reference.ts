import declarations from '../../content/reference/declarations.json' with { type: 'json' };
import packages from '../../content/reference/packages.json' with { type: 'json' };
import elements from '../../content/reference/components.json' with { type: 'json' };

const clean = (name: string) => name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '');
function records(id: string, subpath: string) {
  const label = subpath === '.' ? 'root' : subpath;
  const path = id + subpath.slice(1);
  const entries = declarations
    .filter((item) => item.imports.includes(path))
    .map(({ imports: _, ...item }) => ({
      ...item,
      options: item.options ?? [],
      stability: 'public',
      anchor: `api-${clean(id)}-${clean(label)}-${clean(item.name)}`,
    }));
  entries.sort((a, b) => a.name.localeCompare(b.name));
  return { subpath, label, exports: entries };
}

export const apiReference = {
  packages: packages.map(({ id, entries, ...rest }) => ({
    id,
    name: '@openelement/' + id,
    ...rest,
    subpaths: entries.map((path) => records(id, path)),
  })),
  elements,
};
