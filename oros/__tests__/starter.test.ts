import { expect, test } from 'vitest';
import { starter } from '../src/starter.js';

test('the Oros starter writes a site-owned theme and wires it into the config', () => {
  const files = starter('My Docs');
  expect(files['oros.config.mjs']).toContain("title: 'My Docs'");
  expect(files['oros.config.mjs']).toContain("theme: './theme.css'");
  expect(files['oros.config.mjs']).toContain("colorScheme: 'light dark'");
  expect(files['theme.css']).toContain('@import "@openelement/oros/highlight.css";');
  expect(files['theme.css']).toContain('.oros-layout');
  expect(files['theme.css']).toContain('.sample');
  expect(files['docs/index.md']).toContain('# Welcome to My Docs');
  expect(files['docs/zh/index.md']).toContain('# 欢迎使用 My Docs');
});
