import { readFile } from 'node:fs/promises';
import {
  CREATE_VERSION,
  DEV_SERVER_DEPENDENCY_OVERRIDES,
  DEV_SERVER_STARTER_PIN,
  HONO_STARTER_PIN,
  TAILWIND_STARTER_PIN,
} from './version.ts';

// npm package-name ceiling (validate-npm-package-name); a generated project
// directory must stay a legal package name so `npm init`-style flows and
// registry publication are never blocked by the scaffold itself (L11).
const MAX_PROJECT_NAME_LENGTH = 214;
const PROJECT_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;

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
  // Everything below is a linear scan on purpose: the regex spellings this
  // replaces (`/\/+$/`, `/[-._]+$/`) are quadratic on a long run of the
  // repeated character, which CodeQL rightly reports as a ReDoS shape, and the
  // directory name is host input (a directory really can be named `/////…`).
  // Backslash runs collapse to one '/', then trailing slashes are dropped.
  let normalized = '';
  for (const char of directory) {
    const mapped = char === '\\' ? '/' : char;
    if (mapped === '/' && normalized.endsWith('/')) continue;
    normalized += mapped;
  }
  let normalizedEnd = normalized.length;
  while (normalizedEnd > 0 && normalized[normalizedEnd - 1] === '/') normalizedEnd -= 1;
  const trimmed = normalized.slice(0, normalizedEnd);
  const base = trimmed.slice(trimmed.lastIndexOf('/') + 1);

  // Runs of characters outside the package-name grammar collapse to one '-'.
  let slug = '';
  let inIllegalRun = false;
  for (const char of base.toLowerCase()) {
    const legal =
      (char >= 'a' && char <= 'z') ||
      (char >= '0' && char <= '9') ||
      char === '.' ||
      char === '_' ||
      char === '-';
    if (legal) {
      slug += char;
      inIllegalRun = false;
    } else if (!inIllegalRun) {
      slug += '-';
      inIllegalRun = true;
    }
  }

  // Runs of two or more dots collapse to one dot.
  let dedotted = '';
  let dots = 0;
  for (const char of slug) {
    if (char === '.') {
      dots += 1;
      if (dots > 1) continue;
    } else {
      dots = 0;
    }
    dedotted += char;
  }

  // Strip leading non-alphanumerics and the trailing run of `-._`.
  let start = 0;
  while (start < dedotted.length) {
    const char = dedotted[start];
    if ((char >= 'a' && char <= 'z') || (char >= '0' && char <= '9')) break;
    start += 1;
  }
  let end = dedotted.length;
  while (end > start) {
    const char = dedotted[end - 1];
    if (char === '-' || char === '.' || char === '_') end -= 1;
    else break;
  }
  const cleaned = dedotted.slice(start, end).slice(0, MAX_PROJECT_NAME_LENGTH);
  return cleaned === '' ? 'app' : cleaned;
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
  ['.node-version', '.node-version'],
  ['oros/package.json.tmpl', 'package.json'],
] as const;

export const TEMPLATE_FILES: readonly (readonly [string, string])[] = [
  ['gitignore.tmpl', '.gitignore'],
  ['.node-version', '.node-version'],
  ['README.tmpl', 'README.md'],
  ['AGENTS.md.tmpl', 'AGENTS.md'],
  ['public/openelement-mark.svg', 'public/openelement-mark.svg'],
  ['package.json.tmpl', 'package.json'],
  ['pnpm-workspace.yaml.tmpl', 'pnpm-workspace.yaml'],
  ['tsconfig.json.tmpl', 'tsconfig.json'],
  ['vite.config.ts.tmpl', 'vite.config.ts'],
  // #1411: framework options live in openelement.config.ts; the starter ships
  // it near-empty, so every option comes from a file convention until the user
  // overrides one.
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
  ['app/islands/my-counter.tsx.tmpl', 'app/islands/my-counter.tsx'],
  ['app/islands/my-counter.css', 'app/islands/my-counter.css'],
  ['app/islands/live-timer.tsx.tmpl', 'app/islands/live-timer.tsx'],
  ['app/islands/live-timer.css', 'app/islands/live-timer.css'],
  // The auto-registered layout (the app/layout.tsx
  // convention): owns the shared site chrome every page renders inside.
  ['app/layout.tsx.tmpl', 'app/layout.tsx'],
];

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
    ['$' + '{v.tailwind}']: TAILWIND_STARTER_PIN,
    ['$' + '{v.devServer}']: DEV_SERVER_STARTER_PIN,
    ['$' + '{v.hono}']: HONO_STARTER_PIN,
    ['$' + '{v.honoNodeServer}']: DEV_SERVER_DEPENDENCY_OVERRIDES['@hono/node-server'],
    ['$' + '{v.minimatch}']: DEV_SERVER_DEPENDENCY_OVERRIDES.minimatch,
  };
}

export async function buildTemplates(
  v: ProductVersions,
  projectName: string,
  template: 'showcase' | 'oros' = 'showcase',
): Promise<Record<string, string>> {
  assertUnifiedProductVersions(v);
  const invalid = validateProjectName(projectName);
  if (invalid) throw new Error(`Invalid project name "${projectName}". ${invalid}`);
  const templatesBase = new URL('../templates/', import.meta.url);
  const tokens = {
    ...versionTokens(v),
    ['$' + '{name}']: projectName,
  };
  const entries = await Promise.all(
    (template === 'oros' ? OROS_FILES : TEMPLATE_FILES).map(async ([source, target]) => {
      let content = await readFile(new URL(source, templatesBase), 'utf8');
      for (const [token, value] of Object.entries(tokens)) {
        if (content.includes(token)) content = content.split(token).join(value);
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
