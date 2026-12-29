import { posix } from 'node:path';
import { readFile } from 'node:fs/promises';
import { CREATE_VERSION, OROS_STARTER_VERSION, TAILWIND_STARTER_PIN } from './version.ts';

// npm package-name ceiling (validate-npm-package-name); a generated project
// directory must stay a legal package name so `npm init`-style flows and
// registry publication are never blocked by the scaffold itself (L11).
const MAX_PROJECT_NAME_LENGTH = 214;
const PROJECT_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;

/** The scaffold families the CLI can generate. */
export type TemplateName = 'showcase' | 'oros' | 'http';

/**
 * The explicit-HTTP starter's server entry variants. All three share one
 * template; only `server.ts` and the manifest's dependency list differ (see
 * {@link HTTP_SERVER_FILES} and {@link HTTP_PACKAGE_FILES}).
 */
export type HttpMode = 'wintercg' | 'hono' | 'fetch';

export const DEFAULT_TEMPLATE: TemplateName = 'showcase';
export const HTTP_MODES: readonly HttpMode[] = ['wintercg', 'hono', 'fetch'];
export const DEFAULT_HTTP_MODE: HttpMode = 'wintercg';

export function isHttpMode(value: string): value is HttpMode {
  return HTTP_MODES.includes(value as HttpMode);
}

/**
 * L11: validate the scaffold target name before any filesystem work. Returns
 * an actionable message when the name is unsafe, `null` when it is a legal
 * npm-style package name that cannot escape the current directory.
 */
export function validateProjectName(name: string): string | null {
  if (name.length === 0) return 'Project name must not be empty.';
  if (name.length > MAX_PROJECT_NAME_LENGTH) {
    return `Project name must be at most ${MAX_PROJECT_NAME_LENGTH} characters (npm package-name limit).`;
  }
  if (name.includes('..')) {
    return 'Project name must not contain ".." (path traversal is not allowed).';
  }
  if (name !== name.toLowerCase()) {
    return 'Project name must be lowercase (npm package names cannot contain uppercase letters).';
  }
  if (!PROJECT_NAME_PATTERN.test(name)) {
    return (
      'Project name must start with a lowercase letter or number and may only contain ' +
      'lowercase letters, numbers, dots, underscores, and hyphens.'
    );
  }
  return null;
}

/**
 * The project name for an in-place scaffold (`npm create @openelement .`),
 * derived from the directory's own name and lowered into the package-name
 * grammar {@linkcode validateProjectName} enforces: a host directory called
 * `My App` still generates a legal `my-app` manifest. The result is always a
 * valid name, so the in-place path never fails on the host's directory name;
 * a directory with no usable characters at all (a filesystem root) falls back
 * to `app`.
 */
export function inPlaceProjectName(directory: string): string {
  const slug = posix
    .basename(directory.replaceAll('\\', '/'))
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^[._-]+/, '');
  // Trim the suffix in linear time even for long runs of punctuation.
  let end = slug.length;
  while (end && '._-'.includes(slug[end - 1]!)) end--;
  return slug.slice(0, Math.min(end, MAX_PROJECT_NAME_LENGTH)) || 'app';
}

interface ProductVersions {
  router: string;
  element: string;
}

/**
 * The published starter relies on the support-package same-version release
 * invariant. Package-graph and release-prepare gates verify that invariant;
 * Create deliberately has no runtime registry fallback or mixed-version mode.
 * Caller-supplied versions are validated by `buildTemplates` below.
 */
export function resolveVersions(): ProductVersions {
  return {
    router: CREATE_VERSION,
    element: CREATE_VERSION,
  };
}

export function assertUnifiedProductVersions(versions: ProductVersions): ProductVersions {
  const observed = [...new Set(Object.values(versions))];
  if (observed.length !== 1) {
    throw new Error(
      `Create requires the support-package same-version release invariant; observed ${observed.join(
        ', ',
      )}`,
    );
  }
  return versions;
}

// Keep the showcase mapping shared with the starter toolchain gate.
// Store manifests as .tmpl to avoid introducing nested package roots.
const OROS_FILES = [
  ['gitignore.tmpl', '.gitignore'],
  ['oros/.node-version', '.node-version'],
  ['oros/package.json.tmpl', 'package.json'],
] as const;

export const TEMPLATE_FILES: readonly (readonly [string, string])[] = [
  ['gitignore.tmpl', '.gitignore'],
  ['.node-version', '.node-version'],
  ['README.tmpl', 'README.md'],
  ['AGENTS.md.tmpl', 'AGENTS.md'],
  ['public/openelement-mark.svg', 'public/openelement-mark.svg'],
  ['package.json.tmpl', 'package.json'],
  ['tsconfig.json.tmpl', 'tsconfig.json'],
  ['vite.config.ts.tmpl', 'vite.config.ts'],
  // #1411: framework options live in openelement.config.ts; the starter ships
  // it populated with tailwind.theme and the default head (title, description,
  // favicon), while omitted options still come from file conventions.
  ['openelement.config.ts.tmpl', 'openelement.config.ts'],
  // The @theme role sheet — the ONE styling source (dev serves it directly,
  // build compiles it through the router's Tailwind entry). Every
  // presentation value the scaffold renders is a Tailwind utility in markup;
  // the per-component sheets below hold each root's own box rule, which has
  // no markup to carry it.
  ['app/styles/theme.css', 'app/styles/theme.css'],
  // The structural document-head convention. The config file carries
  // the structured `head` channel (title/description/favicon/scripts); this
  // module carries what a URL list cannot express (meta tags, preloads).
  ['app/head.tsx.tmpl', 'app/head.tsx'],
  ['app/routes/index.tsx.tmpl', 'app/routes/index.tsx'],
  ['app/routes/about.tsx.tmpl', 'app/routes/about.tsx'],
  ['app/routes/404.tsx.tmpl', 'app/routes/404.tsx'],
  ['app/routes/api/ping.ts.tmpl', 'app/routes/api/ping.ts'],
  ['tests/ping.test.ts.tmpl', 'tests/ping.test.ts'],
  ['app/components/my-counter.tsx.tmpl', 'app/components/my-counter.tsx'],
  ['app/components/my-counter.css', 'app/components/my-counter.css'],
  ['app/components/live-timer.tsx.tmpl', 'app/components/live-timer.tsx'],
  ['app/components/live-timer.css', 'app/components/live-timer.css'],
  // The auto-registered layout (the app/layout.tsx
  // convention): owns the shared site chrome every page renders inside.
  ['app/layout.tsx.tmpl', 'app/layout.tsx'],
];

/**
 * The explicit-HTTP starter's shared files. Every HTTP mode gets exactly this
 * set plus the `server.ts` entry from {@link HTTP_SERVER_FILES} and the
 * manifest from {@link HTTP_PACKAGE_FILES}, so the page, README, tsconfig and
 * stylesheet cannot drift between variants.
 */
export const HTTP_TEMPLATE_FILES: readonly (readonly [string, string])[] = [
  ['gitignore.tmpl', '.gitignore'],
  ['.node-version', '.node-version'],
  ['http/README.tmpl', 'README.md'],
  ['http/AGENTS.md.tmpl', 'AGENTS.md'],
  ['http/public/app.css', 'public/app.css'],
  ['http/tsconfig.json.tmpl', 'tsconfig.json'],
  ['http/vite.config.ts.tmpl', 'vite.config.ts'],
  ['http/render.ts.tmpl', 'render.ts'],
  ['http/page.ts.tmpl', 'page.ts'],
  ['http/tests/render.test.ts.tmpl', 'tests/render.test.ts'],
];

/** The server entry payload per HTTP mode. */
export const HTTP_SERVER_FILES: Readonly<Record<HttpMode, readonly [string, string]>> = {
  wintercg: ['http/server.wintercg.ts.tmpl', 'server.ts'],
  hono: ['http/server.hono.ts.tmpl', 'server.ts'],
  fetch: ['http/server.fetch.ts.tmpl', 'server.ts'],
};

/**
 * The manifest payload per HTTP mode. `hono` is the explicit opt-in entry and
 * the only mode whose `server.ts` imports Hono, so only its manifest declares
 * the direct `hono` dependency; `wintercg` and `fetch` install
 * `@openelement/router` alone.
 */
export const HTTP_PACKAGE_FILES: Readonly<Record<HttpMode, readonly [string, string]>> = {
  wintercg: ['http/package.json.tmpl', 'package.json'],
  hono: ['http/package.hono.json.tmpl', 'package.json'],
  fetch: ['http/package.json.tmpl', 'package.json'],
};

/**
 * The scaffold's version tokens: the product release line from `versions` and
 * the dev-side pins from `version.ts`. The pins are consumed HERE and written
 * into `package.json.tmpl` as tokens, so the template cannot restate a version
 * the constants own (S2-12).
 */
function versionTokens(v: ProductVersions): Record<string, string> {
  return {
    ['$' + '{v.router}']: v.router,
    ['$' + '{v.element}']: v.element,
    ['$' + '{v.oros}']: OROS_STARTER_VERSION,
    ['$' + '{v.tailwind}']: TAILWIND_STARTER_PIN,
  };
}

export async function buildTemplates(
  v: ProductVersions,
  projectName: string,
  template: TemplateName = DEFAULT_TEMPLATE,
  http: HttpMode = DEFAULT_HTTP_MODE,
): Promise<Record<string, string>> {
  assertUnifiedProductVersions(v);
  const invalid = validateProjectName(projectName);
  if (invalid) throw new Error(`Invalid project name "${projectName}". ${invalid}`);
  if (!isHttpMode(http)) {
    throw new Error(`Unknown HTTP mode "${String(http)}". Choose ${HTTP_MODES.join(', ')}.`);
  }
  if (template !== 'http' && http !== DEFAULT_HTTP_MODE) {
    throw new Error(`HTTP mode "${http}" is only available with the "http" template.`);
  }
  const templatesBase = new URL('../templates/', import.meta.url);
  const tokens = {
    ...versionTokens(v),
    ['$' + '{name}']: projectName,
  };
  const files =
    template === 'oros'
      ? OROS_FILES
      : template === 'http'
        ? [...HTTP_TEMPLATE_FILES, HTTP_PACKAGE_FILES[http], HTTP_SERVER_FILES[http]]
        : TEMPLATE_FILES;
  const entries = await Promise.all(
    files.map(async ([source, target]) => {
      let content = await readFile(new URL(source, templatesBase), 'utf8');
      for (const [token, value] of Object.entries(tokens)) {
        if (content.includes(token)) content = content.replaceAll(token, () => value);
      }
      if (content.includes('${v.') || content.includes('${name}')) {
        throw new Error(`Unresolved scaffold token in starter template: ${source}`);
      }
      return [target, content] as const;
    }),
  );
  const out = Object.fromEntries(entries);
  if (template === 'oros') {
    // The release packer stages the same module shipped by the Oros CLI.
    const source = import.meta.filename.endsWith('.ts')
      ? new URL('../../../oros/src/starter.js', import.meta.url)
      : new URL('oros/starter.js', templatesBase);
    const { starter } = await import(source.href);
    Object.assign(out, starter(projectName));
  }
  // Code-unit comparison (not localeCompare): deterministic across host
  // locales and matches the test's toSorted() expectation, including
  // uppercase targets like README.md.
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}
