import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build } from 'vite';
import { afterAll, describe, expect, test } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const runtimeEntry = join(here, '../src/runtime/index.ts');
const tmpRoot = join(here, `.bundle-tmp-${process.pid}`);

interface BundleSize {
  readonly raw: number;
  readonly gzip: number;
  readonly code: string;
}

async function bundleEntry(name: string, source: string): Promise<BundleSize> {
  mkdirSync(tmpRoot, { recursive: true });
  const entry = join(tmpRoot, `${name}.ts`);
  writeFileSync(entry, source);
  const result = await build({
    configFile: false,
    root: tmpRoot,
    logLevel: 'silent',
    build: {
      write: false,
      minify: true,
      target: 'es2022',
      rollupOptions: { input: entry },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((item) => item.output ?? []);
  const chunk = outputs.find(
    (item): item is { type: 'chunk'; code: string } => item.type === 'chunk',
  );
  if (!chunk) throw new Error(`no chunk emitted for ${name}`);
  const raw = Buffer.byteLength(chunk.code, 'utf8');
  const gzip = gzipSync(Buffer.from(chunk.code, 'utf8'), { level: 9 }).length;
  return { raw, gzip, code: chunk.code };
}

function lightCounterSource(): string {
  return `
import { defineIsland, signal, tpl, walk, tx, at, on } from ${JSON.stringify(runtimeEntry)};
defineIsland('my-counter', {
  mount({ root, hydrate }) {
    const count = signal(0);
    if (!hydrate) root.appendChild(tpl('<button type="button">-</button><output>0</output><button type="button">+</button>')());
    const dec = walk(root, [0]);
    const out = walk(root, [1]);
    const inc = walk(root, [2]);
    tx(out, () => count.value);
    at(inc, 'disabled', () => count.value >= 10);
    on(dec, 'click', () => count.value--);
    on(inc, 'click', () => count.value++);
  },
});
`;
}

function shadowCounterSource(): string {
  return `
import { defineIsland, signal, tpl, walk, tx, on } from ${JSON.stringify(runtimeEntry)};
defineIsland('my-shadow-counter', {
  root: 'shadow',
  styles: ['/counter.css'],
  mount({ root, hydrate }) {
    const count = signal(0);
    if (!hydrate) root.appendChild(tpl('<button type="button">-</button><output>0</output><button type="button">+</button>')());
    const dec = walk(root, [0]);
    const out = walk(root, [1]);
    const inc = walk(root, [2]);
    tx(out, () => count.value);
    on(dec, 'click', () => count.value--);
    on(inc, 'click', () => count.value++);
  },
});
`;
}

describe('island bundle size', () => {
  test('light MyCounter island stays under the 3,000 B gzip budget (less than half of Beta 3/PR #1951)', async () => {
    const result = await bundleEntry('light-counter', lightCounterSource());
    console.log(
      `[bundle-size] my-counter light: raw=${result.raw} B gzip=${result.gzip} B (budget 3000 B)`,
    );
    expect(result.gzip).toBeLessThan(3000);
  });

  test('shadow DSD counter stays under the 2,800 B gzip budget (less than half of Beta 3/PR #1951)', async () => {
    const result = await bundleEntry('shadow-counter', shadowCounterSource());
    console.log(
      `[bundle-size] my-shadow-counter shadow: raw=${result.raw} B gzip=${result.gzip} B (budget 2800 B)`,
    );
    expect(result.gzip).toBeLessThan(2800);
  });

  afterAll(() => {
    rmSync(tmpRoot, { recursive: true, force: true });
  });
});
