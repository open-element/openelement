/**
 * DUP-01 wiring: the plugin instance builds its discovery scan sources from the
 * SAME compiler project its transform compiles in.
 *
 * `scan-module-sources-ownership.test.ts` proves the capability contract (scan
 * sources built from a project read that project's own frozen facts; direct
 * scans own an explicit project instead of a module-level singleton). This file
 * pins the composition point: `createOpenPlugin` must hand
 * `createModuleScanSources` the very project `compilerProjectOf` exposes for the
 * mounted `open:compiled-element` plugin — otherwise the scans would silently
 * fall back to a private project and the two owners could drift apart again.
 */
import { expect, test, vi } from 'vitest';

const captured = vi.hoisted(() => ({
  projects: [] as unknown[],
}));

vi.mock('../src/vite/internal/scan-module-sources.ts', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../src/vite/internal/scan-module-sources.ts')>();
  return {
    ...actual,
    createModuleScanSources: (project: unknown) => {
      captured.projects.push(project);
      return actual.createModuleScanSources(
        project as Parameters<typeof actual.createModuleScanSources>[0],
      );
    },
  };
});

const { createOpenPlugin } = await import('../src/vite/plugin.ts');
const { compilerProjectOf } = await import('../src/vite/internal/compiler-project.ts');

test('createOpenPlugin builds scan sources from its transform project', () => {
  captured.projects.length = 0;
  const plugins = createOpenPlugin();
  const compiler = plugins.find((plugin) => plugin.name === 'open:compiled-element');
  expect(compiler, 'the composed plugin list mounts the compiler plugin').toBeDefined();

  expect(captured.projects, 'one scan-sources owner per plugin instance').toHaveLength(1);
  expect(captured.projects[0]).toBe(compilerProjectOf(compiler!));
});
