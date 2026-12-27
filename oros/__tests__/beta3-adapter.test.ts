import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { build, createServer } from 'vite';
import { expect, test } from 'vitest';
import { openElement } from '@openelement/router/vite';
import { articleJsx, oros } from '../src/adapter.js';

test('Oros rejects executable HTML while preserving text and attributes', () => {
  expect(articleJsx('<p class="intro">Hello &amp; world</p>')).toContain('class={"intro"}');
  expect(() => articleJsx('<script>alert(1)</script>')).toThrow('executable');
});

test('Oros public adapter serves and builds bilingual content through Router', async () => {
  const parent = join(process.cwd(), 'www', '.openElement');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 'beta3-adapter-'));
  let server: Awaited<ReturnType<typeof createServer>> | undefined;
  try {
    await mkdir(join(root, 'content/en'), { recursive: true });
    await mkdir(join(root, 'content/zh'), { recursive: true });
    await mkdir(join(root, 'app/routes'), { recursive: true });
    await writeFile(join(root, 'content/en/start.md'), '# Start\n\nWelcome to OpenElement.\n');
    await writeFile(join(root, 'content/zh/start.md'), '# 开始\n\n欢迎使用 OpenElement。\n');
    await writeFile(join(root, 'package.json'), '{"type":"module","private":true}');
    const config = () => ({
      configFile: false as const,
      root,
      logLevel: 'silent' as const,
      plugins: [
        openElement({
          layout: false,
          tailwind: false,
          adapters: [oros({ input: ['content/**/*.md'], origin: 'https://example.test' })],
        }),
      ],
    });
    server = await createServer({ ...config(), server: { port: 0, host: '127.0.0.1' } });
    await server.listen();
    const address = server.httpServer!.address();
    if (!address || typeof address === 'string') throw Error('Missing server address');
    const response = await fetch('http://127.0.0.1:' + address.port + '/en/start');
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('Welcome to OpenElement');
    await server.close();
    server = undefined;
    await build(config());
    expect(await readFile(join(root, 'dist-public/en/start/index.html'), 'utf8')).toContain(
      'Welcome to OpenElement',
    );
    expect(await readFile(join(root, 'dist-public/zh/start/index.html'), 'utf8')).toContain(
      '欢迎使用',
    );
    expect(await readFile(join(root, 'dist-public/sitemap.xml'), 'utf8')).toContain(
      'https://example.test/zh/start',
    );
  } finally {
    await server?.close();
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);
