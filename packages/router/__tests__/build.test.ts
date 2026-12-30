import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { buildSSG } from '../src/cli/build-ssg.ts';
import { generateClientEntry } from '../src/vite/internal/ssg/index.ts';
import { buildPlugin } from '../src/vite/build.ts';
import { OpenElementBuildContext } from '../src/vite/build-context.ts';

// Stop at the real Phase 1 handoff. Static-only and request-time fixtures
// exercise the actual SSG build.
vi.mock('../src/cli/build-ssg.ts', () => ({ buildSSG: vi.fn() }));

describe('build - generateClientEntry', () => {
  test('returns empty comment when no islands', () => {
    const code = generateClientEntry([]);
    expect(code).toContain('No islands detected');
    expect(code.includes('hydrate')).toEqual(false);
  });

  test('generates dynamic imports for island files', () => {
    const islands = [
      {
        tagName: 'my-counter',
        modulePath: '/app/components/my-counter.ts',
        strategy: 'idle' as const,
      },
      {
        tagName: 'theme-toggle',
        modulePath: '/app/components/theme-toggle.ts',
        strategy: 'idle' as const,
      },
    ];
    const code = generateClientEntry(islands);
    // All islands use dynamic import for CE auto-upgrade
    expect(code).toContain('import("/app/components/my-counter.ts")');
    expect(code).toContain('import("/app/components/theme-toggle.ts")');
  });

  test('idle islands install capture before scheduling and guard constructor registration', () => {
    const code = generateClientEntry([
      { tagName: 'my-counter', modulePath: '/app/components/my-counter.ts', strategy: 'idle' },
    ]);
    expect(code).toMatch(/if \(!customElements\.get\(['"]my-counter['"]\)\)/);
    expect(code).toMatch(/customElements\.define\(['"]my-counter['"], Ctor\)/);
    expect(code).toContain('openElement Client Entry');
    expect(code).toContain('idle: ["my-counter"]');
    expect(code).toContain('virtual:open-client-runtime/scheduler');
    const captureCall = '__installPreHydrationCapture(document, __tags);';
    expect(code).toContain(captureCall);
    expect(code.includes('ensurePreHydrationClickCapture();')).toEqual(false);
    // The static document service installs before the scheduler can dispatch
    // either kind of island activation.
    const captureIndex = code.indexOf(captureCall);
    expect(code.indexOf('var __scheduler')).toBeGreaterThan(captureIndex);
    expect(code).toContain('return import("/app/components/my-counter.ts")');
    expect(code).not.toContain('__loadElementRuntime');
    // The declared list is assigned before the island module can define, and
    // the scheduler that starts activations comes after both.
    expect(code).toContain('var __tags = ["my-counter"];');
    expect(code.indexOf('var __tags =')).toBeLessThan(captureIndex);
  });
});

async function closeProject(
  command: 'build' | 'serve',
  options: Parameters<typeof buildPlugin>[0] = {},
  base = '/',
) {
  const root = await mkdtemp(join(tmpdir(), 'oe-build-handoff-'));
  try {
    const ctx = new OpenElementBuildContext(options);
    const plugin = buildPlugin(options, ctx);
    expect(plugin.name).toBe('open:build');
    const configure = plugin.configResolved as (config: unknown) => void;
    const close = plugin.closeBundle as () => Promise<void>;
    configure({
      command,
      root,
      base,
      publicDir: join(root, 'public'),
      build: { copyPublicDir: true },
    });
    const ssg = vi.mocked(buildSSG).mockReset();
    if (command === 'serve') {
      await close();
      expect(ssg).not.toHaveBeenCalled();
      expect(ctx.phase3.root).toBe('');
      expect(ctx.phase3.outDir).toBe('dist');
      return;
    }
    const stop = new Error('expected SSG handoff');
    ssg.mockRejectedValueOnce(stop);
    await expect(close()).rejects.toBe(stop);
    expect(ssg).toHaveBeenCalledTimes(1);
    expect(ssg.mock.calls[0]?.[0]).toBe(ctx);
    expect(ctx.isComplete(1)).toBe(true);
    expect(ctx.isComplete(3)).toBe(false);
    expect(ctx.phase3.root).toBe(root);
    return ctx;
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test('serve skips build finalization', async () => {
  await closeProject('serve');
});

test('an empty project hands default build metadata to SSG', async () => {
  const ctx = await closeProject('build');
  expect(ctx?.phase3).toMatchObject({ outDir: 'dist', base: '/', ssrNoExternal: [] });
  expect(ctx?.phase1).toMatchObject({
    islandTagNames: [],
    packageManifests: [],
    packageIslandDecls: [],
  });
});

test('the SSG handoff carries custom paths, normalized base and serialized patterns', async () => {
  const ctx = await closeProject(
    'build',
    {
      build: { outDir: 'custom-dist' },
      islandsDir: 'src/islands',
      routesDir: 'src/routes',
      html: { lang: 'zh', title: 'My App' },
      island: { upgradeStrategy: 'load' },
      ssr: { noExternal: [/@openelement\/.*/i, 'lit'] },
    },
    '/base',
  );
  expect(ctx?.phase3).toMatchObject({
    outDir: 'custom-dist',
    base: '/base/',
    islandsDir: 'src/islands',
    routesDir: 'src/routes',
    html: { lang: 'zh', title: 'My App' },
    upgradeStrategy: 'load',
    ssrNoExternal: [{ __type: 'RegExp', source: '@openelement\\/.*', flags: 'i' }, 'lit'],
  });
});
