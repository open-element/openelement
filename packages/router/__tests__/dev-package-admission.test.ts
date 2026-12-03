import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { createServer, type ViteDevServer } from 'vite';
import { expect, test, vi } from 'vitest';
import { openElement } from '../src/vite/index.ts';

const PACKAGE = '@probe/route-only';
const TAG = 'probe-route-only';
const ENTRY = '/.openElement/tailwind.css';

function route(importPackage: boolean): string {
  return `import { definePage } from '@openelement/router';
import '../components/package-edge.ts';
${importPackage ? `import '${PACKAGE}/widget';` : ''}
export function HomePage() {
  return <main><${TAG}></${TAG}></main>;
}
export default definePage(HomePage);
`;
}

async function delivery(server: ViteDevServer): Promise<unknown> {
  const address = server.httpServer?.address();
  if (!address || typeof address === 'string') return null;
  const origin = `http://127.0.0.1:${address.port}`;
  try {
    const page = await fetch(origin);
    const html = await page.text();
    const style = await fetch(origin + ENTRY, { headers: { accept: 'text/css' } });
    const css = await style.text();
    return {
      page: page.status,
      component: html.includes(`<${TAG}`),
      ssrExport: html.includes('probe from the server export'),
      linked: html.includes(ENTRY),
      css: style.status,
      theme: css.includes('--color-route-probe'),
    };
  } catch {
    // The request can land in the short gap while Vite replaces the server.
    return null;
  }
}

test.each(['native config', 'inline plugins'] as const)(
  'route and transitive imports update the required package stylesheet with %s',
  async (mode) => {
    const router = resolve(import.meta.dirname!, '..');
    const fixtures = join(router, '__test_fixtures__');
    await mkdir(fixtures, { recursive: true });
    const root = await realpath(await mkdtemp(join(fixtures, 'dev-route-admission-')));
    const previousCwd = process.cwd();
    let server: ViteDevServer | undefined;
    try {
      const routeFile = join(root, 'app/routes/index.tsx');
      const packageEdge = join(root, 'app/components/package-edge.ts');
      const installed = join(root, 'node_modules', PACKAGE);
      await mkdir(join(root, 'app/routes'), { recursive: true });
      await mkdir(join(root, 'app/components'), { recursive: true });
      await mkdir(join(root, 'node_modules/@openelement'), { recursive: true });
      await mkdir(installed, { recursive: true });
      await symlink(router, join(root, 'node_modules/@openelement/router'), 'junction');
      await writeFile(
        join(root, 'package.json'),
        JSON.stringify({ name: 'route-only-app', type: 'module' }),
      );
      await writeFile(
        join(root, 'vite.config.ts'),
        `
import { openElement } from '@openelement/router/vite';
export default { plugins: openElement() };
`,
      );
      await writeFile(
        join(installed, 'package.json'),
        JSON.stringify({
          name: PACKAGE,
          version: '1.0.0',
          type: 'module',
          exports: {
            './widget': { browser: './browser.tsx', node: './widget.tsx', default: './widget.tsx' },
            './manifest': './manifest.js',
          },
        }),
      );
      await writeFile(
        join(installed, 'browser.tsx'),
        `
import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({ root: 'shadow' });
export default function ProbeWidget() { return <span class='p-8'>probe from the browser export</span>; }
`,
      );
      await writeFile(
        join(installed, 'widget.tsx'),
        `
import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({ root: 'shadow' });
export default function ProbeWidget() { return <span class='p-8'>probe from the server export</span>; }
`,
      );
      await writeFile(
        join(installed, 'theme.css'),
        '@theme static { --color-route-probe: #123456; }',
      );
      const manifest = {
        packageName: PACKAGE,
        declarations: [
          {
            tagName: TAG,
            className: 'ProbeWidgetElement',
            openElement: {
              module: `${PACKAGE}/widget`,
              ssr: true,
              dsd: true,
              ssrHostExport: 'ProbeWidget__ssrHost',
              tailwind: { required: true, sources: ['./theme.css'] },
            },
          },
        ],
      };
      await writeFile(
        join(installed, 'manifest.js'),
        `export const manifest = ${JSON.stringify(manifest)};`,
      );
      await writeFile(routeFile, route(true));
      await writeFile(packageEdge, 'export {};');
      process.chdir(root);
      server = await createServer({
        root,
        configLoader: 'native',
        logLevel: 'silent',
        ...(mode === 'inline plugins' ? { configFile: false, plugins: openElement() } : {}),
        server: { host: '127.0.0.1', port: 0, ws: false },
      });
      await server.listen();
      const running = server;
      const restart = vi.spyOn(running, 'restart');
      const admitted = {
        page: 200,
        component: true,
        ssrExport: true,
        linked: true,
        css: 200,
        theme: true,
      };
      const removed = {
        page: 200,
        component: true,
        ssrExport: false,
        linked: false,
        css: 404,
        theme: false,
      };
      expect(await delivery(running)).toEqual(admitted);

      await writeFile(routeFile, route(false));
      await expect.poll(() => delivery(running), { timeout: 15000 }).toEqual(removed);
      expect(restart).toHaveBeenCalledTimes(1);

      // Vite replaces the restart function with the one from the new server.
      const secondRestart = vi.spyOn(running, 'restart');
      await writeFile(packageEdge, `import '${PACKAGE}/widget';`);
      await expect.poll(() => delivery(running), { timeout: 15000 }).toEqual(admitted);
      expect(secondRestart).toHaveBeenCalledTimes(1);

      const thirdRestart = vi.spyOn(running, 'restart');
      await writeFile(packageEdge, 'export {};');
      await expect.poll(() => delivery(running), { timeout: 15000 }).toEqual(removed);
      expect(thirdRestart).toHaveBeenCalledTimes(1);
    } finally {
      await server?.close();
      process.chdir(previousCwd);
      await rm(root, { recursive: true, force: true });
    }
  },
);
