import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { runCommand } from '../../../tools/lib/node-command.ts';
import {
  installPackedStarterDependencies,
  preparePackedStarter,
  readPackedStarterManifest,
  stagePackedStarterDependencies,
} from '../../../tools/release/consumer-packaged-starter-setup.ts';
import { runRouterBuild } from '../../lib/qualify-harness/build-router.ts';
import { fixtureDir, THIRD_PARTY_IMPORTS } from './qualify-corpus.ts';

function decodeHtmlAttribute(value: string): string {
  return value
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

export async function verifySsrHtml(appDir: string): Promise<void> {
  const html = await readFile(join(appDir, 'dist-public', 'third-party-wc', 'index.html'), 'utf8');
  // Foreign tags remain opaque hosts. The corpus separately verifies each
  // authored light child inside its own host. The legacy marker is not emitted.
  for (const expected of [
    '<wc-fixture',
    '<wc-lit-counter',
    '<sl-button',
    '<sl-switch',
    '<sl-dialog',
    '<md-filled-button',
    '<md-outlined-text-field',
    '<md-switch',
    '<wc-native-badge',
    '<wc-fast-counter',
    '<ion-button',
    'label="Lit counter"',
    'variant="primary"',
    'label="Shoelace Dialog"',
    'value="interop"',
  ]) {
    if (!html.includes(expected)) {
      throw new Error(`SSR output missing ${expected}`);
    }
  }
  if (/\bdata-eid=/.test(html)) throw new Error('SSR output emitted legacy data-eid marker');
  if (html.includes('/client/islands/')) {
    throw new Error('SSR output references legacy /client/islands/ assets');
  }
  const loader =
    /<script[^>]*\bsrc="(\/client\/assets\/oe-island-loader-[^"]+\.js)"[^>]*\bdata-oe-islands="([^"]*)"[^>]*><\/script>/.exec(
      html,
    );
  if (!loader) throw new Error('SSR output missing the clean island loader registry');
  const registry = JSON.parse(decodeHtmlAttribute(loader[2]!)) as Record<string, string>;
  for (const tag of [
    'wc-fixture',
    'wc-open-child',
    'wc-open-fast',
    'wc-open-light',
    'wc-open-native',
    'wc-open-nested',
    'wc-open-stencil',
  ]) {
    if (typeof registry[tag] !== 'string' || !registry[tag]!.startsWith('/client/assets/')) {
      throw new Error(`Island registry missing ${tag}: ${JSON.stringify(registry[tag])}`);
    }
  }
  if ('wc-unused-late' in registry) {
    throw new Error('Unused wc-unused-late island must not enter the page registry');
  }
}

export const FIXTURE_SOURCE_FILES = [
  'app/routes/third-party-wc.tsx',
  'app/components/page-third-party-wc.tsx',
  'app/components/wc-fixture.tsx',
  'app/components/wc-fixture.css',
  'app/components/wc-open-child.tsx',
  'app/components/wc-open-fast.tsx',
  'app/components/wc-open-light.tsx',
  'app/components/wc-open-native.tsx',
  'app/components/wc-open-nested.tsx',
  'app/components/wc-open-stencil.tsx',
  'app/components/wc-unused-late.tsx',
  'app/client/wc-client.ts',
  'app/client/wc-late-hosts.ts',
  // A3: the Stencil source and its build config, compiled in the temp app.
  'stencil/src/wc-stencil-host.tsx',
  'stencil/tsconfig.json',
  'stencil/stencil.config.ts',
] as const;

// The installed Create CLI and the application live in sibling directories.
// Install only after the exact candidate archives and library pins are in place.
export async function prepareFixtureApp(tmpRoot: string): Promise<string> {
  const setup = await preparePackedStarter(tmpRoot);
  const appDir = setup.starter;
  const manifest = await readPackedStarterManifest(appDir);
  Object.assign(manifest.dependencies, THIRD_PARTY_IMPORTS, {
    '@lit-labs/ssr': '3.3.1',
    '@lit-labs/ssr-client': '1.1.8',
  });
  await stagePackedStarterDependencies(setup, manifest);
  await installPackedStarterDependencies(setup, {
    installLabel: 'Third-party Web Components',
    consumerLabel: 'Third-party Web Components',
  });
  for (const file of FIXTURE_SOURCE_FILES) {
    const dest = join(appDir, file);
    await mkdir(dirname(dest), { recursive: true });
    await copyFile(join(fixtureDir, file), dest);
  }
  for (const file of ['material.ts', 'route.ts']) {
    await mkdir(join(appDir, 'tests'), { recursive: true });
    await copyFile(join(fixtureDir, 'adapter', file), join(appDir, 'tests', file));
  }
  // Stencil owns its decorator settings and declaration output. The app
  // consumes the emitted component and types, including after OE cleans dist.
  const bin = join(appDir, 'node_modules', '.bin');
  const stencil = { stdin: 'null', cwd: join(appDir, 'stencil') } as const;
  await runCommand(join(bin, 'stencil'), ['build'], stencil);
  await runCommand(join(bin, 'tsc'), ['--noEmit'], stencil);
  await runRouterBuild(appDir);
  await runCommand('pnpm', ['run', 'typecheck'], { stdin: 'null', cwd: appDir });
  return appDir;
}
