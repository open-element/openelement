import { expect, test } from 'vitest';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { runCli } from '../src/cli/commands.ts';
import { createTempRoot, removeTempRoot, writeMiniApp } from './test-app.ts';

function captureIo(cwd: string): {
  cwd: string;
  out: () => string;
  err: () => string;
  io: { cwd: string; stdout: (text: string) => void; stderr: (text: string) => void };
} {
  let stdout = '';
  let stderr = '';
  return {
    cwd,
    out: () => stdout,
    err: () => stderr,
    io: {
      cwd,
      stdout: (text: string) => {
        stdout += text;
      },
      stderr: (text: string) => {
        stderr += text;
      },
    },
  };
}

test('oe explain --json reports routes, API routes, head, and live/static components', async () => {
  const root = await createTempRoot('oe-cli-explain-');
  try {
    await writeMiniApp(root, { includeStaticShell: true });
    const output = captureIo(root);
    const code = await runCli(['explain', '--json'], output.io);
    expect(code).toBe(0);
    const payload = JSON.parse(output.out()) as {
      routes: Array<{ path: string; file: string; kind: string }>;
      apiRoutes: Array<{ path: string; methods: string[] }>;
      layout: string | null;
      head: string | null;
      components: Array<{
        tag: string;
        liveness: string;
        rootMode: string;
        reason: string;
        cssImports: string[];
        file: string;
      }>;
    };
    expect(payload.routes.map((route) => route.path)).toEqual(
      expect.arrayContaining(['/', '/about']),
    );
    expect(payload.apiRoutes).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: '/api/ping', methods: ['GET'] })]),
    );
    expect(payload.head).toBe('app/head.tsx');
    expect(payload.layout).toBeNull();
    const counter = payload.components.find((component) => component.tag === 'my-counter');
    expect(counter).toBeDefined();
    expect(counter!.liveness).toBe('live');
    expect(counter!.rootMode).toBe('light');
    expect(counter!.reason).toContain('signal');
    expect(counter!.cssImports).toEqual(['./my-counter.css']);
    const shell = payload.components.find((component) => component.tag === 'site-shell');
    expect(shell).toBeDefined();
    expect(shell!.liveness).toBe('static');
    expect(shell!.reason.length).toBeGreaterThan(0);
    expect(shell!.cssImports).toEqual([]);

    const human = captureIo(root);
    expect(await runCli(['explain'], human.io)).toBe(0);
    expect(human.out()).toContain('/api/ping');
    expect(human.out()).toContain('<my-counter>');
  } finally {
    await removeTempRoot(root);
  }
});

test('oe doctor --json passes healthy projects and fails on collision, sidecar, and SSR global diagnostics', async () => {
  const root = await createTempRoot('oe-cli-doctor-');
  try {
    await writeMiniApp(root, { includeStaticShell: true });
    await writeFile(path.join(root, 'vite.config.ts'), 'export default {};\n');
    const clean = captureIo(root);
    expect(await runCli(['doctor', '--json'], clean.io)).toBe(0);
    const cleanPayload = JSON.parse(clean.out()) as {
      ok: boolean;
      node: { ok: boolean };
      config: { ok: boolean };
      issues: unknown[];
    };
    expect(cleanPayload.ok).toBe(true);
    expect(cleanPayload.node.ok).toBe(true);
    expect(cleanPayload.config.ok).toBe(true);
    expect(cleanPayload.issues).toEqual([]);
  } finally {
    await removeTempRoot(root);
  }

  const collisionRoot = await createTempRoot('oe-cli-collision-');
  try {
    await writeMiniApp(collisionRoot);
    await writeFile(path.join(collisionRoot, 'vite.config.ts'), 'export default {};\n');
    await mkdir(path.join(collisionRoot, 'app/components/nested'), { recursive: true });
    const componentSource = `import { signal } from '@openelement/element';
export default function Widget() {
  const count = signal(0);
  return <button onClick={() => count.value++}>{count.value}</button>;
}
`;
    await writeFile(path.join(collisionRoot, 'app/components/foo-widget.tsx'), componentSource);
    await writeFile(
      path.join(collisionRoot, 'app/components/nested/foo-widget.tsx'),
      componentSource,
    );
    const collision = captureIo(collisionRoot);
    expect(await runCli(['doctor', '--json'], collision.io)).toBe(1);
    const payload = JSON.parse(collision.out()) as {
      ok: boolean;
      issues: Array<{ code: string; severity: string }>;
    };
    expect(payload.ok).toBe(false);
    expect(payload.issues.some((issue) => issue.code === 'OEC9056')).toBe(true);
  } finally {
    await removeTempRoot(collisionRoot);
  }

  const legacyRoot = await createTempRoot('oe-cli-legacy-');
  try {
    await writeMiniApp(legacyRoot);
    await writeFile(path.join(legacyRoot, 'vite.config.ts'), 'export default {};\n');
    await writeFile(
      path.join(legacyRoot, 'app/components/legacy.tsx'),
      `export const openElement = { tag: 'legacy-widget' };
export default function Legacy() {
  return <div>Legacy</div>;
}
`,
    );
    await writeFile(
      path.join(legacyRoot, 'app/components/ssr-global.tsx'),
      `export default function SsrGlobal() {
  const found = document.querySelector('h1');
  return <div>{String(found)}</div>;
}
`,
    );
    const legacy = captureIo(legacyRoot);
    expect(await runCli(['doctor', '--json'], legacy.io)).toBe(1);
    const payload = JSON.parse(legacy.out()) as {
      ok: boolean;
      issues: Array<{ code: string; severity: string }>;
    };
    expect(payload.ok).toBe(false);
    expect(payload.issues.some((issue) => issue.code === 'OEC9051')).toBe(true);
    expect(payload.issues.some((issue) => issue.code === 'OEC9043')).toBe(true);
  } finally {
    await removeTempRoot(legacyRoot);
  }
});

test('oe cem extracts WCCG CEM JSON across live islands only', async () => {
  const root = await createTempRoot('oe-cli-cem-');
  try {
    await writeMiniApp(root, { includeStaticShell: true });
    const output = captureIo(root);
    expect(await runCli(['cem', '--out', 'build/cem.json'], output.io)).toBe(0);
    const manifest = JSON.parse(await readFile(path.join(root, 'build/cem.json'), 'utf8')) as {
      schemaVersion: string;
      modules: Array<{
        path: string;
        declarations: Array<{ tagName?: string; name: string }>;
      }>;
    };
    expect(manifest.schemaVersion).toBe('2.1.0');
    const tags = manifest.modules.flatMap((module) =>
      module.declarations.map((declaration) => declaration.tagName),
    );
    expect(tags).toEqual(expect.arrayContaining(['my-counter', 'live-timer']));
    expect(tags).not.toContain('site-shell');
    expect(manifest.modules.some((module) => module.path.includes('site-shell'))).toBe(false);
  } finally {
    await removeTempRoot(root);
  }
});
