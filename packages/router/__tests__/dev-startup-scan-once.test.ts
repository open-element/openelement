import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { createServer, type ViteDevServer } from 'vite';
import { OpenElementBuildContext } from '../src/vite/build-context.ts';
import { createOpenPlugin } from '../src/vite/plugin.ts';
import * as admission from '../src/vite/internal/ssg/derived-admission.ts';
import * as routes from '../src/vite/internal/ssg/route-scanner.ts';
import * as islands from '../src/vite/internal/ssg/island-scanner.ts';

vi.mock('../src/vite/internal/ssg/derived-admission.ts', { spy: true });
vi.mock('../src/vite/internal/ssg/route-scanner.ts', { spy: true });
vi.mock('../src/vite/internal/ssg/island-scanner.ts', { spy: true });

test.each([
  { middlewareMode: false, packageIslands: 'auto' },
  { middlewareMode: true, packageIslands: 'manual' },
] as const)(
  'Vite completes one discovery pass before consumers configure ($middlewareMode, $packageIslands)',
  async ({ middlewareMode, packageIslands }) => {
    const root = await mkdtemp(join(tmpdir(), 'oe-dev-startup-'));
    let server: ViteDevServer | undefined;
    vi.clearAllMocks();
    try {
      await mkdir(join(root, 'app/routes'), { recursive: true });
      await mkdir(join(root, 'app/components'));
      await writeFile(
        join(root, 'app/routes/index.tsx'),
        `export const tagName = 'index-page';
export default function Page() { return <main></main>; }`,
      );
      await writeFile(
        join(root, 'app/components/my-island.tsx'),
        'export const openElement = { hydrate: "idle" };\nexport default function MyIsland() { return null; }',
      );
      const ctx = new OpenElementBuildContext({ packageIslands, layout: false });
      const configured = vi.fn(() => {
        expect(ctx.phase1.cachedRoutes).toEqual([
          expect.objectContaining({ path: '/', type: 'page' }),
        ]);
        expect(ctx.phase1.islandFiles).toEqual(['my-island.tsx']);
      });
      server = await createServer({
        root,
        configFile: false,
        logLevel: 'silent',
        server: { middlewareMode, ws: false, watch: null, host: '127.0.0.1' },
        plugins: [
          ...createOpenPlugin({ packageIslands, layout: false }, ctx),
          { name: 'consume-open-discovery', configureServer: configured },
        ],
      });
      if (!middlewareMode) await server.listen(0);
      expect(configured).toHaveBeenCalledTimes(1);
      expect(routes.scanRoutes).toHaveBeenCalledTimes(1);
      expect(islands.scanIslands).toHaveBeenCalledTimes(1);
      expect(admission.deriveAdmittedPackages).toHaveBeenCalledTimes(
        packageIslands === 'auto' ? 1 : 0,
      );
    } finally {
      await server?.close();
      await rm(root, { recursive: true, force: true });
    }
  },
);
