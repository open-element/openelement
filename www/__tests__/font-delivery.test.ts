import { expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (file: string) => readFileSync(join(import.meta.dirname, '..', file), 'utf8');

test('self-hosted fonts use pinned packages and swap in the document font stacks', () => {
  const { dependencies } = JSON.parse(read('package.json'));
  const css = read('site-css.css');
  const stacks = [...css.matchAll(/--font-(?:sans|mono|serif)\s*:\s*([^;]+);/g)].map(
    (match) => match[1]!,
  );
  const sources = [...read('openelement.config.ts').matchAll(/['"](@fontsource[^'"]+\.css)['"]/g)];
  expect(sources).toHaveLength(4);
  for (const [, source] of sources) {
    const name = source!.split('/').slice(0, 2).join('/');
    expect(dependencies[name]).toMatch(/^\d+\.\d+\.\d+$/);
    const sheet = read('node_modules/' + source);
    const faces = [...sheet.matchAll(/@font-face\s*\{([^}]+)\}/g)];
    expect(faces.length).toBeGreaterThan(0);
    for (const [, face] of faces) {
      expect(face).toMatch(/font-display:\s*swap/);
      const family = face!.match(/font-family:\s*([^;]+)/)?.[1];
      expect(stacks.some((stack) => family && stack.includes(family))).toBe(true);
    }
  }
});
