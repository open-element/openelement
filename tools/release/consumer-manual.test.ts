import { resolveModulePath } from 'exsolve';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test } from 'vitest';
import { CONSUMER_NPM_FLAGS } from './consumer-packaged-process.ts';
import { verifyManual } from './pack-surface-scan.ts';

test(
  'offline manual follows the caller through a nested install and upgrade',
  { timeout: 30000 },
  () => {
    const root = mkdtempSync(join(tmpdir(), 'oros-reader-'));
    const nested = join(root, 'nested');
    const author = join(root, 'author');
    const npm = (cwd: string, ...args: string[]) =>
      execFileSync('npm', [...args, '--offline', ...CONSUMER_NPM_FLAGS, '--silent'], {
        cwd,
        encoding: 'utf8',
      }).trim();
    try {
      mkdirSync(author);
      mkdirSync(nested);
      for (const dir of [root, nested]) writeFileSync(join(dir, 'package.json'), '{}');
      const archives = ['old', 'check'].map((entry, i) => {
        writeFileSync(
          join(author, 'package.json'),
          JSON.stringify({
            name: 'manual-probe',
            type: 'module',
            version: `${i + 1}.0.0`,
            exports: { ['./' + entry]: './index.js', './agent-docs.json': './agent-docs.json' },
          }),
        );
        writeFileSync(
          join(author, 'index.js'),
          "export const check = n => { if (n < 0) throw Error('ERR_NEGATIVE'); return n }",
        );
        writeFileSync(
          join(author, 'README.md'),
          `## Offline task — Validate input

- Environment: \`Node\`
- Entry: \`manual-probe/${entry}\`
- Symbols: \`check\`
- Diagnostics: \`ERR_NEGATIVE\`

Use a nonnegative value, e.g. \`check(2)\`. Expect 2.
`,
        );
        execFileSync(
          process.execPath,
          [
            '--input-type=module',
            '-e',
            `
        import {metadata} from './src/content/core.js';
        import { writeManual } from './src/manual.js';
        import { readFileSync } from 'node:fs';
        process.chdir(process.argv[1]);
        const entries = await metadata(['README.md']);
        await writeManual(entries, JSON.parse(readFileSync('package.json', 'utf8')), '.');
      `,
            author,
          ],
          { cwd: join(import.meta.dirname, '../../oros') },
        );
        return join(root, npm(author, 'pack', '--pack-destination', root));
      });
      const install = (cwd: string, archive: string) => npm(cwd, 'install', archive);
      const discover = (cwd: string, version: string, entry: string) => {
        const dir = dirname(
          resolveModulePath('manual-probe/agent-docs.json', { from: cwd, cache: false }),
        );
        const read = (path: string) => readFileSync(join(dir, path), 'utf8');
        verifyManual(read);
        const index = JSON.parse(read('agent-docs.json'));
        expect(index.version).toBe(version);
        const task = index.tasks.find((t: { diagnostics: string[] }) =>
          t.diagnostics.includes('ERR_NEGATIVE'),
        );
        expect(task.entry).toBe('manual-probe/' + entry);
        expect(task.symbols).toEqual(['check']);
        expect(
          JSON.parse(read(task.file)).find((r: { anchor: string }) => r.anchor === task.anchor)
            .markdown,
        ).toContain('check(2)');
        // Run the trusted fixture, never code extracted from a dependency's records.
        // A fresh process also drops Node's package exports cache after an upgrade.
        execFileSync(
          process.execPath,
          [
            '--input-type=module',
            '-e',
            `
        import assert from 'node:assert/strict';
        import {check} from 'manual-probe/${entry}';
        assert.throws(() => check(-1), /ERR_NEGATIVE/);
        assert.equal(check(2), 2);
        if ('${entry}' === 'check') assert.throws(() => import.meta.resolve('manual-probe/old'), {code:'ERR_PACKAGE_PATH_NOT_EXPORTED'});
      `,
          ],
          { cwd },
        );
        return read;
      };
      install(root, archives[0]!);
      install(nested, archives[1]!);
      const old = discover(root, '1.0.0', 'old')('agent-docs.json');
      discover(nested, '2.0.0', 'check');
      install(root, archives[1]!);
      const current = discover(root, '2.0.0', 'check');
      expect(() =>
        verifyManual((file) => (file === 'agent-docs.json' ? old : current(file))),
      ).toThrow('identity');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);
