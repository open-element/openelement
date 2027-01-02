import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build } from 'vite';
import { afterAll, describe, expect, test } from 'vitest';
import { compileComponent } from '../src/index.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const starterCounter = readFileSync(
  fileURLToPath(
    new URL('../../create/templates/app/components/my-counter.tsx.tmpl', import.meta.url),
  ),
  'utf8',
);
const tmpRoot = join(here, `.bundle-tmp-${process.pid}`);

interface BundleResult {
  readonly raw: number;
  readonly gzip: number;
}

async function bundleClientCode(
  name: string,
  code: string,
  cssFile?: string,
): Promise<BundleResult> {
  mkdirSync(tmpRoot, { recursive: true });
  if (cssFile) writeFileSync(join(tmpRoot, cssFile), '/* stub */\n');
  const entry = join(tmpRoot, `${name}.js`);
  writeFileSync(entry, code);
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
  return { raw, gzip };
}

const shadowCounterSource = `import { signal } from "@openelement/element";
import "./shadow-counter.css";

export default function ShadowCounter() {
  const count = signal(0);
  return (
    <template shadowrootmode="open">
      <button type="button" onClick={() => count.value--}>−</button>
      <output>{count.value}</output>
      <button type="button" onClick={() => count.value++}>+</button>
    </template>
  );
}`;

afterAll(() => {
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe('compile speed and client bundle size', () => {
  test('compiles the starter counter well under 20 ms cold and 5 ms warm', () => {
    const coldStart = performance.now();
    const cold = compileComponent(starterCounter, { filePath: 'app/components/my-counter.tsx' });
    const coldMs = performance.now() - coldStart;
    expect(cold.liveness).toBe('live');

    const warmSamples: number[] = [];
    for (let index = 0; index < 8; index++) {
      const start = performance.now();
      compileComponent(starterCounter, { filePath: 'app/components/my-counter.tsx' });
      warmSamples.push(performance.now() - start);
    }
    warmSamples.sort((a, b) => a - b);
    const warmMedian = warmSamples[Math.floor(warmSamples.length / 2)]!;
    console.log(
      `[compile-speed] starter my-counter: cold=${coldMs.toFixed(2)}ms warm_median=${warmMedian.toFixed(2)}ms`,
    );
    expect(coldMs).toBeLessThan(20);
    expect(warmMedian).toBeLessThan(5);
  });

  test('compiled real MyCounter Light DOM island stays under 3,200 B gzip', async () => {
    const compiled = compileComponent(starterCounter, {
      filePath: 'app/components/my-counter.tsx',
    });
    const result = await bundleClientCode('my-counter', compiled.clientCode, 'my-counter.css');
    console.log(
      `[bundle-size] compiled my-counter light: raw=${result.raw} B gzip=${result.gzip} B (budget 3200 B)`,
    );
    expect(result.gzip).toBeLessThan(3200);
  });

  test('compiled Shadow DSD counter stays under 2,800 B gzip', async () => {
    const compiled = compileComponent(shadowCounterSource, {
      filePath: 'app/components/shadow-counter.tsx',
      styles: ['/shadow-counter.css'],
    });
    expect(compiled.rootMode).toBe('shadow');
    const result = await bundleClientCode(
      'shadow-counter',
      compiled.clientCode,
      'shadow-counter.css',
    );
    console.log(
      `[bundle-size] compiled shadow counter: raw=${result.raw} B gzip=${result.gzip} B (budget 2800 B)`,
    );
    expect(result.gzip).toBeLessThan(2800);
  });
});
