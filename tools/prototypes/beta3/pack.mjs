import { cp, mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { execFileSync } from 'node:child_process';
import { readPackages } from '../../lib/package-graph.ts';
import { buildVpPackageDist, synthesizedPackedManifest } from '../../lib/vp-pack.ts';
import { deriveAllDependencies } from '../../release/npm-manifest-dependencies.ts';
import { writePackedGeneratedElements } from '../../lib/packed-generated-elements.ts';

// Build from the current source into an isolated directory. Never alter release artifacts.
const root = await mkdtemp(join(tmpdir(), 'oe-beta3-pack-'));
const packages = await readPackages();
const dependencies = deriveAllDependencies(packages);
const names = ['element', 'router', 'create', 'compiler', 'protocol'];
const manifests = new Map();
for (const name of names) {
  const pkg = packages.find((item) => item.name === `@openelement/${name}`);
  if (!pkg) throw Error(`Missing ${name}`);
  const source = JSON.parse(await readFile(join(pkg.dir, 'package.json'), 'utf8'));
  const deps = dependencies.get(pkg.name) ?? {};
  const dist = join(root, 'dist', name);
  console.log(`Compiling ${pkg.name}`);
  await buildVpPackageDist({
    pkg,
    outDir: dist,
    dependencies: deps,
    peerDependencies: source.peerDependencies ?? {},
  });
  const target = join(root, 'packages', name);
  await mkdir(target, { recursive: true });
  await cp(dist, join(target, 'src'), { recursive: true });
  if (name === 'create') {
    await cp(join(pkg.dir, 'templates'), join(target, 'templates'), { recursive: true });
    const starter = join(target, 'templates', 'oros', 'starter.js');
    await mkdir(dirname(starter), { recursive: true });
    await cp('oros/src/starter.js', starter);
    await cp('oros/src/starter-templates', join(target, 'templates', 'oros', 'starter-templates'), {
      recursive: true,
    });
  }
  const manifest = synthesizedPackedManifest(pkg);
  manifest.dependencies = deps;
  if (source.peerDependencies) manifest.peerDependencies = source.peerDependencies;
  if (source.peerDependenciesMeta) manifest.peerDependenciesMeta = source.peerDependenciesMeta;
  if (source.bin)
    manifest.bin = Object.fromEntries(
      Object.entries(source.bin).map(([key, value]) => [key, value.replace(/\.ts$/, '.js')]),
    );
  if (name === 'create')
    manifest.bin = {
      'openelement-create': './src/cli.js',
      'create-openelement': './src/cli.js',
    };
  manifests.set(name, manifest);
  await writePackedGeneratedElements(pkg, target);
}

const element = join(root, 'packages', 'element');
const elementManifest = manifests.get('element');
for (const name of ['compiler', 'protocol']) {
  await cp(join(root, 'packages', name, 'src'), join(element, 'embedded', name, 'src'), {
    recursive: true,
  });
  elementManifest.exports[`./internal/beta3-${name}/*`] = {
    types: `./embedded/${name}/src/*.d.ts`,
    import: `./embedded/${name}/src/*.js`,
    default: `./embedded/${name}/src/*.js`,
  };
}
elementManifest.exports['./vite'] = {
  types: './embedded/compiler/src/vite.d.ts',
  import: './embedded/compiler/src/vite.js',
  default: './embedded/compiler/src/vite.js',
};
elementManifest.exports['./package'] = {
  types: './embedded/compiler/src/package.d.ts',
  import: './embedded/compiler/src/package.js',
  default: './embedded/compiler/src/package.js',
};
// Resolve each original export to its emitted path. The prototype exposes private
// generated paths through Element while keeping a single implementation.
const replacements = new Map();
for (const name of ['compiler', 'protocol']) {
  for (const [key, value] of Object.entries(manifests.get(name).exports)) {
    if (!value.import) continue;
    const stem = value.import.replace(/^\.\/src\//, '').replace(/\.js$/, '');
    const original = `@openelement/${name}${key === '.' ? '' : key.slice(1)}`;
    replacements.set(original, `@openelement/element/internal/beta3-${name}/${stem}`);
  }
}
async function rewrite(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) await rewrite(file);
    else if (/\.(js|d\.ts)$/.test(entry.name)) {
      const source = await readFile(file, 'utf8');
      const result = source.replace(
        /(['"])(@openelement\/(?:compiler|protocol)(?:\/[^'"]*)?)\1/g,
        (match, quote, specifier) =>
          replacements.has(specifier) ? `${quote}${replacements.get(specifier)}${quote}` : match,
      );
      if (result !== source) await writeFile(file, result);
    }
  }
}
await rewrite(element);
await rewrite(join(root, 'packages', 'router'));
// The shared initialization module installs the fallback before a route table is built.
// This is a staging experiment. The production design still needs bundle-size review.
const routerRoot = join(root, 'packages', 'router', 'src');
const identityDir = join(element, 'embedded/compiler/src/internal');
const identityFile = join(identityDir, 'package-identity.js');
const identitySource = await readFile(identityFile, 'utf8');
await writeFile(
  identityFile,
  identitySource.replace('from "node:module"', 'from "./find-package-json.js"'),
);
await cp(
  new URL('./find-package-json.mjs', import.meta.url),
  join(identityDir, 'find-package-json.js'),
);
await writeFile(
  join(routerRoot, 'internal', 'url-pattern-init.js'),
  "import 'urlpattern-polyfill';\n",
);
for (const entry of [
  'internal/router/url-pattern-router.js',
  'vite/index.js',
  'vite/internal/server-runtime/mod.js',
]) {
  const file = join(routerRoot, entry);
  const source = await readFile(file, 'utf8');
  const init = relative(dirname(file), join(routerRoot, 'internal/url-pattern-init.js'));
  await writeFile(file, "import '" + (init.startsWith('.') ? init : './' + init) + "';\n" + source);
}
// Node 22 lacks import.meta.main. Exercise a compatible CLI dispatcher in staging.
for (const [name, file] of [
  ['router', 'src/cli/node-version.js'],
  ['create', 'src/node-version.js'],
]) {
  const path = join(root, 'packages', name, file);
  const source = await readFile(path, 'utf8');
  await writeFile(
    path,
    source.replace(
      'const MINIMUM_NODE_VERSION = "24.2.0"',
      'const MINIMUM_NODE_VERSION = "22.12.0"',
    ),
  );
}
const cli = join(routerRoot, 'cli/cli.js');
const cliSource = await readFile(cli, 'utf8');
await writeFile(
  cli,
  "#!/usr/bin/env node\nimport { realpathSync as probeRealpath } from 'node:fs';\n" +
    "import { fileURLToPath as probeFileURL } from 'node:url';\n" +
    cliSource
      .replace(/^#![^\n]*\n/, '')
      .replace(
        'if (import.meta.main)',
        'if (import.meta.main ?? (process.argv[1] && probeRealpath(process.argv[1]) === probeFileURL(import.meta.url)))',
      ),
);
for (const name of ['element', 'router', 'create']) {
  const manifest = manifests.get(name);
  const deps = { ...manifest.dependencies };
  if (name === 'router' || name === 'create') manifest.engines = { node: '>=22.12.0' };
  if (name === 'element') {
    deps['import-meta-resolve'] = '4.2.0';
    deps['pkg-up'] = '4.0.0';
    for (const [key, value] of Object.entries(manifests.get('compiler').dependencies ?? {})) {
      if (!key.startsWith('@openelement/')) deps[key] = value;
    }
    manifest.peerDependencies = { ...manifest.peerDependencies, vite: '>=8.1.7' };
    manifest.peerDependenciesMeta = { ...manifest.peerDependenciesMeta, vite: { optional: true } };
  }
  if (name === 'router') deps['urlpattern-polyfill'] = '10.1.0';
  delete deps['@openelement/compiler'];
  delete deps['@openelement/protocol'];
  for (const [peer, meta] of Object.entries(manifest.peerDependenciesMeta ?? {})) {
    if (meta.optional) delete deps[peer];
  }
  if (Object.keys(deps).length) manifest.dependencies = deps;
  else delete manifest.dependencies;
  const dir = join(root, 'packages', name);
  await writeFile(join(dir, 'package.json'), JSON.stringify(manifest, null, 2));
  execFileSync('npm', ['pack', '--ignore-scripts', '--pack-destination', root], {
    cwd: dir,
    stdio: 'pipe',
  });
}
console.log(`Candidate tarballs: ${root}`);
await writeFile(
  join(root, 'README.txt'),
  `Prototype built from ${relative(process.cwd(), root)}\n`,
);
