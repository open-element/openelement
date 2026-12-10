import { expect, test } from 'vitest';
import { CompiledElementError } from '../../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';

test.each([
  ['callback source', 'props.rows.map((row, i, rows) => <li>{rows.length}</li>)', 'rows)'],
  ['thisArg', 'props.rows.map((row) => <li>{row}</li>, null)', 'null'],
  ['async callback', 'props.rows.map(async (row) => <li>{row}</li>)', 'async'],
  ['generator callback', 'props.rows.map(function* (row) { return <li>{row}</li>; })', 'function*'],
  ['rest parameter', 'props.rows.map((...rows) => <li>{rows[0]}</li>)', '...rows'],
  ['default parameter', 'props.rows.map((row = "a") => <li>{row}</li>)', 'row ='],
  ['optional method', 'props.rows.map?.((row) => <li>{row}</li>)', 'map?.'],
])('reports an authored diagnostic for %s', (_form, expression, near) => {
  const file = '/app/Rows.tsx';
  const tag = 'oe-map-call-boundary';
  const source = `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({
  tag: '${tag}', root: 'shadow', hydrate: 'load',
  properties: { rows: { attribute: false, default: [] } },
});
export default function Rows(props: { rows: string[] }) {
  return <ul>{${expression}}</ul>;
}`;
  try {
    compileGeneratedElementIfAdmitted(source, file, { site: { tag, root: 'shadow' } });
  } catch (error) {
    if (!(error instanceof CompiledElementError)) throw error;
    const authored = source.indexOf(near, source.indexOf(expression));
    expect(error.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          file,
          code: 'OEC9042',
          line: 7,
          start: expect.any(Number),
        }),
      ]),
    );
    expect(error.diagnostics.some(({ start, end }) => start <= authored && end > authored)).toBe(
      true,
    );
    return;
  }
  throw new Error('Expected the list compiler to diagnose unsupported map semantics');
});
