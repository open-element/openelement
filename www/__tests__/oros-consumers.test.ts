import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { expect, test } from 'vitest';

test.each(['../package.json', '../../oros-site/package.json'])(
  '%s delegates the site lifecycle to its declared Oros and Vite installation',
  (site) => {
    const from = new URL(site, import.meta.url);
    const { scripts, dependencies, devDependencies } = JSON.parse(readFileSync(from, 'utf8'));
    for (const command of ['dev', 'build', 'preview']) {
      expect(scripts[command]).toBe('oros ' + command);
      expect(scripts['pre' + command]).toBeUndefined();
      expect(scripts['post' + command]).toBeUndefined();
    }
    expect(devDependencies['@openelement/oros']).toBeTruthy();
    expect({ ...dependencies, ...devDependencies }.vite).toBeTruthy();
    execFileSync(
      process.execPath,
      ['--input-type=module', '--eval', "await import('@openelement/oros/generator')"],
      { cwd: new URL('.', from) },
    );
  },
);
