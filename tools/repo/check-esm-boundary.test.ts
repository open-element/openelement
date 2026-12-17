import { SHIPPED_SOURCE_ROOTS } from './version-bump-shipped.ts';
import { expect, test } from 'vitest';
import { scanModuleSyntax, scanExportsConditions } from './check-esm-boundary.ts';

test('esm gate accepts pure ESM modules', () => {
  expect(
    scanModuleSyntax([
      {
        path: 'packages/router/src/index.ts',
        text: `import { handler } from './x.js';\nexport const y = 1;\n`,
      },
    ]),
  ).toEqual([]);
  expect(
    scanExportsConditions([{ path: 'p/package.json', exports: { '.': './src/index.ts' } }]),
  ).toEqual([]);
});

test('esm gate flags CJS syntax, tracked extensions, and require conditions', () => {
  expect(
    scanExportsConditions([
      { path: 'p/package.json', exports: { '.': ['./index.js', './index.cjs'] } },
    ]),
  ).toHaveLength(1);
  const violations = scanModuleSyntax([
    { path: 'a.ts', text: `const x = require('y');\n` },
    { path: 'b.ts', text: `module.exports = {};\n` },
    { path: 'c.ts', text: `console.log(__dirname);\n` },
  ]);
  expect(violations.length).toEqual(3);
  expect(
    scanExportsConditions([
      {
        path: 'p/package.json',
        exports: { '.': { import: './a.js', require: './a.cjs' } },
      },
    ]).length,
  ).toEqual(1);
});

test('checks executable syntax even in scanners and rejects compilation options', () => {
  for (const text of [
    'import { createRequire as load } from "node:module"',
    'const options = { module: ts.ModuleKind.CommonJS }',
    'build({ format: ["esm", "cjs"] })',
    'exports.flag = true',
    'module["exports"] = 1',
    'const options = { module: ts.ModuleKind["CommonJS"] }',
    'require.resolve(id)',
    'import foo = require("foo")',
    'export = handler',
  ])
    expect(scanModuleSyntax([{ path: 'test.ts', text }]), text).not.toEqual([]);
  expect(
    scanModuleSyntax([
      { path: 'test.ts', text: '// require(name)\nconst example = "module.exports";' },
    ]),
  ).toEqual([]);
});

test('shipped sources keep schema dependencies and the signal engine behind their boundaries', () => {
  const text = `// import 'zod'
 const label='@preact/signals';
 import 'zod';
 export { object } from 'valibot/mini';
 import type {Z} from 'npm:zod@3';
 type S = import('@preact/signals').Signal;
 await import('@preact/signals-core');
 import {z} from './z-order.ts';`;
  for (const root of SHIPPED_SOURCE_ROOTS) {
    const path = root + '/probe.ts';
    expect(scanModuleSyntax([{ path, text }]).map((v) => v.where)).toEqual(
      [3, 4, 5, 6, 7].map((n) => path + ':' + n),
    );
  }
  expect(
    scanModuleSyntax([
      {
        path: 'packages/element/src/internal/signal/preact-engine.ts',
        text: "import '@preact/signals-core'",
      },
      { path: 'tests/fixtures/fixture.ts', text },
    ]),
  ).toEqual([]);
});
