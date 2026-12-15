import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test } from 'vitest';
import { verifyManual } from './pack-surface-scan.ts';

test(
  'offline manual follows the caller through a nested install and upgrade',
  { timeout: 30000 },
  () => {
    const root = mkdtempSync(join(tmpdir(), 'oros-reader-'));
    const nested = join(root, 'nested');
    const author = join(root, 'author');
    const npm = (cwd: string, ...args: string[]) =>
      execFileSync(
        'npm',
        [...args, '--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--silent'],
        { cwd, encoding: 'utf8' },
      ).trim();
    try {
      mkdirSync(author);
      mkdirSync(nested);
      for (const dir of [root, nested]) writeFileSync(join(dir, 'package.json'), '{}');
      const archives = ['old', 'check'].map((entry, i) => {
        writeFileSync(
          join(author, 'package.json'),
          JSON.stringify({
            name: 'manual-probe',
            version: `${i + 1}.0.0`,
            exports: { ['./' + entry]: './index.cjs', './agent-docs.json': './agent-docs.json' },
          }),
        );
        writeFileSync(
          join(author, 'index.cjs'),
          "exports.check = n => { if (n < 0) throw Error('ERR_NEGATIVE'); return n }",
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
        import createGenerator from '@doc-kit/core';
        import { setConfig } from '@doc-kit/core/utils/configuration/index.mjs';
        import { writeManual } from './manual.mjs';
        import { readFileSync } from 'node:fs';
        process.chdir(process.argv[1]);
        const config = await setConfig({ input: ['README.md'], target: ['@doc-kit/core/metadata'], threads: 1 });
        const [entries] = await createGenerator().runGenerators(config);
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
        const require = createRequire(join(cwd, 'reader.cjs'));
        const dir = dirname(require.resolve('manual-probe/agent-docs.json'));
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
            '-e',
            `
        const assert = require('node:assert/strict');
        const {check} = require('manual-probe/${entry}');
        assert.throws(() => check(-1), /ERR_NEGATIVE/);
        assert.equal(check(2), 2);
        if ('${entry}' === 'check') assert.throws(() => require.resolve('manual-probe/old'), {code:'ERR_PACKAGE_PATH_NOT_EXPORTED'});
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
