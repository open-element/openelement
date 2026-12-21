/** Exercise npm resolution before newer framework releases exist. Only scratch provider versions change. */
import { CONSUMER_NPM_FLAGS } from './consumer-packaged-process.ts';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { findPackageJSON } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inc, prerelease, satisfies } from 'semver';
import { TAILWIND_STARTER_PIN } from '../../packages/create/src/version.ts';
import { ROOT_DEV_PINS } from '../lib/root-dev-pins.ts';
import { PACKAGE_VERSION } from '../lib/release-roster.ts';
import { extractTarGz } from '../lib/tarball-inspect.ts';
import { runConsumerOrThrow } from './consumer-packaged-process.ts';
import { resolvePackedAppTarballs } from './consumer-packaged-tarballs.ts';

const router = '@openelement/router';
const compiler = '@openelement/compiler';
const protocol = '@openelement/protocol';
const element = '@openelement/element';
const ui = '@openelement/ui';
const newer =
  inc(PACKAGE_VERSION, prerelease(PACKAGE_VERSION) ? 'prerelease' : 'patch') ??
  assert.fail('Invalid release version');
const edges: Record<string, string[]> = {
  [router]: [compiler, protocol, element],
  [compiler]: [protocol],
  [element]: [protocol],
  [ui]: [element],
  [protocol]: [],
};
const archives = await resolvePackedAppTarballs(Object.keys(edges));
const manifest = async (path: string) => JSON.parse(await readFile(path, 'utf8'));

async function probe(upgraded: string[], framework: boolean) {
  const root = await mkdtemp(join(tmpdir(), 'oe-mixed-'));
  try {
    const deps: Record<string, string> = {};
    for (const { name, path } of archives) {
      if (!framework && (name === element || name === ui)) continue;
      if (!upgraded.includes(name)) {
        deps[name] = 'file:' + path;
        continue;
      }
      const stage = join(root, 'providers', name);
      await extractTarGz(await readFile(path), stage);
      const file = join(stage, 'package', 'package.json');
      const pkg = await manifest(file);
      assert.equal(pkg.version, PACKAGE_VERSION);
      await writeFile(file, JSON.stringify({ ...pkg, version: newer }));
      deps[name] = 'file:' + join(stage, 'package');
    }
    if (framework)
      Object.assign(deps, {
        vite: ROOT_DEV_PINS.vite,
        tailwindcss: TAILWIND_STARTER_PIN,
        '@tailwindcss/vite': TAILWIND_STARTER_PIN,
      });
    await writeFile(
      join(root, 'package.json'),
      JSON.stringify({ private: true, type: 'module', dependencies: deps }),
    );
    await runConsumerOrThrow(
      'npm',
      ['install', '--prefer-offline', '--install-links', ...CONSUMER_NPM_FLAGS],
      root,
    );

    // Check the resolution seen by each importer, including the optional peer.
    const installed = (name: string) => join(root, 'node_modules', name, 'package.json');
    for (const { name } of archives) {
      if (!deps[name]) {
        assert(!existsSync(installed(name)), name);
        continue;
      }
      const pkg = await manifest(installed(name));
      assert.equal(pkg.name, name);
      assert.equal(pkg.version, upgraded.includes(name) ? newer : PACKAGE_VERSION, name);
      if (name === router) {
        assert.equal(pkg.peerDependenciesMeta[element].optional, true);
        assert.equal(pkg.peerDependenciesMeta[compiler].optional, true);
      }
      for (const target of edges[name]) {
        const range = (
          name === router && (target === element || target === compiler)
            ? pkg.peerDependencies
            : pkg.dependencies
        )[target];
        assert.equal(range, '>=' + PACKAGE_VERSION, name + ' → ' + target);
        assert(satisfies(newer, range) && !satisfies('0.0.0', range));
        const resolve = () => findPackageJSON(target, pathToFileURL(installed(name)));
        if (deps[target]) assert.equal(resolve(), installed(target), name + ' → ' + target);
        else assert.throws(resolve, { code: 'ERR_MODULE_NOT_FOUND' });
      }
    }
    const smoke = `
      import assert from 'node:assert/strict';
      import { createRouteMiddleware } from '@openelement/router/http';
      import { compileServerComponentModule } from '@openelement/compiler';
      import { VOID_TAGS } from '@openelement/protocol/void-tags';
      const route = createRouteMiddleware([{ path: '/items/:id', handlers: {
        GET: (_, ctx) => new Response(ctx.params.id),
      } }]);
      const response = await route(new Request('https://example.test/items/7'), () => assert.fail());
      assert.equal(await response.text(), '7');
      assert(VOID_TAGS.has('input') && !VOID_TAGS.has('label'));
      const source = 'export function Field() { return <label>Name<input /></label> }';
      assert.deepEqual(compileServerComponentModule(source, 'field.tsx', {}).components, ['Field']);
    `;
    await runConsumerOrThrow('node', ['--input-type=module', '-e', smoke], root);
    if (framework) {
      await mkdir(join(root, 'app/routes'), { recursive: true });
      await writeFile(
        join(root, 'vite.config.ts'),
        `import {openElement} from '@openelement/router/vite';
        export default {plugins:openElement({layout:false,packageIslands:['@openelement/ui']})};`,
      );
      await writeFile(
        join(root, 'app/routes/index.tsx'),
        `import {definePage} from '@openelement/router';
        export function Home() {
          return <main><open-code-block><pre><code>{'one < two'}</code></pre></open-code-block></main>;
        }
        export default definePage(Home, { renderIntent: { mode: 'static' } });`,
      );
      await runConsumerOrThrow('node', ['node_modules/@openelement/router/src/cli/build.js'], root);
      const html = await readFile(join(root, 'dist-public/index.html'), 'utf8');
      assert.match(
        html,
        /<open-code-block><template shadowrootmode="open">.*data-oe-static-styles.*part="copy".*<code>one &lt; two<\/code>/s,
      );
    }
    console.log(
      'PASS mixed',
      PACKAGE_VERSION,
      'simulated',
      newer,
      upgraded.join(', '),
      framework ? 'UI SSG' : 'without Element',
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

await probe([compiler, protocol], false);
await probe([protocol], true);
await probe([compiler, element], true);
