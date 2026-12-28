import { cp, mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { readPackages } from '../lib/package-graph.ts';
import { buildVpPackageDist, synthesizedPackedManifest } from '../lib/vp-pack.ts';
import { deriveAllDependencies } from './npm-manifest-dependencies.ts';
import { writePackedGeneratedElements } from '../lib/packed-generated-elements.ts';

// Build from the current source into an isolated directory. Never alter release artifacts.
const root = await mkdtemp(join(tmpdir(), 'oe-beta3-candidate-'));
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
  if (name === 'create') {
    const versionFile = join(target, 'src', 'version.js');
    const version = await readFile(versionFile, 'utf8');
    await writeFile(versionFile, version.replaceAll('1.0.0-beta.2', '1.0.0-beta.3'));
  }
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
const legacy = new Map();
async function rewriteLegacy(folder) {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const file = join(folder, entry.name);
    if (entry.isDirectory()) await rewriteLegacy(file);
    else if (/\.(js|d\.ts)$/.test(entry.name)) {
      const source = await readFile(file, 'utf8');
      const result = source.replace(
        /(['"])(@openelement\/(?:element|router)\/[^'"]+)\1/g,
        (match, quote, specifier) =>
          legacy.has(specifier) ? quote + legacy.get(specifier) + quote : match,
      );
      if (source !== result) await writeFile(file, result);
    }
  }
}
for (const name of ['element', 'router', 'create']) {
  const manifest = manifests.get(name);
  manifest.version = '1.0.0-beta.3';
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
  // The lexer changed its result shape in v3. Keep the build ledger on the
  // version used to compile and test the candidate.
  if (deps['es-module-lexer']) deps['es-module-lexer'] = '2.3.2';
  delete deps['@openelement/compiler'];
  delete deps['@openelement/protocol'];
  if (deps['@openelement/element']) deps['@openelement/element'] = '1.0.0-beta.3';
  if (deps['@openelement/router']) deps['@openelement/router'] = '1.0.0-beta.3';
  for (const [peer, meta] of Object.entries(manifest.peerDependenciesMeta ?? {})) {
    if (meta.optional) delete deps[peer];
  }
  if (Object.keys(deps).length) manifest.dependencies = deps;
  else delete manifest.dependencies;
  // Retain explicitly named ABI paths for generated code while keeping the
  // author-facing subpath list small.
  const publicPaths =
    name === 'element'
      ? new Set(['.', './html', './vite', './package', './jsx-runtime', './jsx-dev-runtime'])
      : name === 'router'
        ? new Set(['.', './vite', './client', './http', './middleware'])
        : new Set(['.']);
  for (const [key, target] of Object.entries(manifest.exports ?? {})) {
    if (publicPaths.has(key) || key.startsWith('./internal/')) continue;
    const internal = './internal/beta3-legacy/' + key.slice(2);
    manifest.exports[internal] = target;
    legacy.set('@openelement/' + name + key.slice(1), '@openelement/' + name + internal.slice(1));
    delete manifest.exports[key];
  }
  const dir = join(root, 'packages', name);
  await rewriteLegacy(dir);
  await writeFile(join(dir, 'package.json'), JSON.stringify(manifest, null, 2));
  execFileSync('npm', ['pack', '--ignore-scripts', '--pack-destination', root], {
    cwd: dir,
    stdio: 'pipe',
  });
}
console.log(`Candidate tarballs: ${root}`);
await writeFile(join(root, 'README.txt'), `Beta 3 candidate built from ${process.cwd()}\n`);
