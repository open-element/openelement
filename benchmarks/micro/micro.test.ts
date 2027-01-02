/**
 * Clean-slate microbenchmark self-checks.
 *
 * These assert deterministic compiler and signal invariants — never durations —
 * for the Clean-Slate compiler/runtime pipeline that ships. The retired class-lane
 * and generated-element benchmark fixtures referenced internal modules that no
 * longer exist in Beta 4.
 */
import { expect, test } from 'vitest';
import { analyzeModule, compileComponent } from '@openelement/compiler';
import { batch, computed, effect, signal, untrack } from '@openelement/element';

const KEYED_TABLE = `
import { signal } from '@openelement/element';

export default function KeyedTable(props: { rows: { id: number; label: string }[] }) {
  const rows = signal(props.rows);
  return (
    <table>
      <tbody>
        {rows.value.map((row) => (
          <tr key={row.id} data-id={row.id}>
            <td class="col-md-1">{row.id}</td>
            <td class="col-md-4">{row.label}</td>
            <td><button type="button" onClick={() => rows.value = rows.value.filter((item) => item.id !== row.id)}>Remove</button></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
`;

test('compiler micro pipeline: keyed table compiles to a live client module and SSR producer', () => {
  const analysis = analyzeModule(KEYED_TABLE, '/bench/keyed-table.tsx');
  expect(analysis.diagnostics).toEqual([]);
  expect(analysis.tag).toBe('keyed-table');
  expect(analysis.defaultComponent?.liveness).toBe('live');
  expect(analysis.defaultComponent?.rootMode).toBe('light');
  expect(analysis.defaultComponent?.props.map((prop) => prop.name)).toEqual(['rows']);

  const compiled = compileComponent(KEYED_TABLE, { filePath: '/bench/keyed-table.tsx' });
  expect(compiled.tag).toBe('keyed-table');
  expect(compiled.clientCode).toContain('defineIsland("keyed-table"');
  expect(compiled.clientCode).toContain('each(');
  expect(compiled.clientCode).toContain('on(');
  expect(compiled.ssrCode).toContain('function KeyedTable__ssr');
  expect(compiled.ssrCode).toContain('.map(');
  expect(compiled.clientCode.length).toBeGreaterThan(0);
  expect(compiled.ssrCode.length).toBeGreaterThan(0);
});

test('signal micro pipeline: one write updates dependent computed and effect exactly once', () => {
  const count = signal(0);
  const doubled = computed(() => count.value * 2);
  const observed: number[] = [];
  const dispose = effect(() => {
    observed.push(doubled.value);
  });
  expect(observed).toEqual([0]);
  batch(() => {
    count.value = 1;
    count.value = 2;
    count.value = 3;
  });
  expect(observed).toEqual([0, 6]);
  expect(untrack(() => doubled.value)).toBe(6);
  dispose();
  count.value = 4;
  expect(observed).toEqual([0, 6]);
});
