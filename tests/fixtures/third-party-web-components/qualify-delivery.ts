import { hash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { resolveModuleURL } from 'exsolve';
import type { PublicFiles } from '../../../packages/router/src/vite/internal/publish-manifest.ts';

// Build just the two registration entries with the consumer's Vite. Comparing
// digests avoids assigning a shared chunk to the library that named the file.
export async function measureDelivery(
  appDir: string,
  publicDir: string,
  files: PublicFiles,
  requests: Record<string, string[]>,
) {
  const vite: typeof import('vite') = await import(
    resolveModuleURL('vite', { from: appDir, cache: false })
  );
  const result = await vite.build({
    root: appDir,
    configFile: false,
    logLevel: 'warn',
    build: {
      write: false,
      rolldownOptions: {
        input: {
          'wc-client': 'app/client/wc-client.ts',
          'wc-late-hosts': 'app/client/wc-late-hosts.ts',
        },
        preserveEntrySignatures: 'strict',
        output: { entryFileNames: '[name]-[hash].js', chunkFileNames: '[name]-[hash].js' },
      },
    },
  });
  if (!('output' in result)) throw Error('Expected one Vite comparison build');
  const standalone = result.output.flatMap((chunk) =>
    chunk.type === 'chunk'
      ? [
          {
            path: chunk.fileName,
            sha256: hash('sha256', chunk.code),
            bytes: Buffer.byteLength(chunk.code),
            gzip: gzipSync(chunk.code, { level: 9 }).length,
          },
        ]
      : [],
  );
  const scripts = await Promise.all(
    [...files.values()]
      .filter((file) => file.path.endsWith('.js'))
      .map(async ({ path, size, sha256 }) => ({
        path,
        sha256,
        bytes: size,
        gzip: gzipSync(await readFile(join(publicDir, path)), { level: 9 }).length,
        standalone: standalone.find((chunk) => chunk.sha256 === sha256)?.path ?? null,
      })),
  );
  function totals(chunks: { bytes: number; gzip: number }[]) {
    return {
      count: chunks.length,
      bytes: chunks.reduce((sum, c) => sum + c.bytes, 0),
      gzip: chunks.reduce((sum, c) => sum + c.gzip, 0),
    };
  }
  return {
    vite: vite.version,
    standalone: { ...totals(standalone), chunks: standalone },
    application: totals(scripts),
    identical: totals(scripts.filter((script) => script.standalone)),
    scripts,
    requested: Object.fromEntries(
      Object.entries(requests).map(([engine, paths]) => {
        const chunks = scripts.filter((script) => paths.includes(script.path));
        if (!chunks.length || chunks.length !== paths.length)
          throw Error(engine + ': unexpected JS request inventory: ' + paths.join(', '));
        return [
          engine,
          {
            ...totals(chunks),
            identical: totals(chunks.filter((script) => script.standalone)),
            paths,
          },
        ];
      }),
    ),
  };
}
