import { expect, test } from 'vitest';
import { compileGeneratedElementCrossModuleIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';

const FILE = '/proj/app/components/counter-card.tsx';
const SOURCE = `
export const openElement = ({
  properties: {
    count: { reflect: true, default: 0 },
    label: { default: 'untitled' },
    padding: { attribute: false },
  },
  hydrate: 'idle',
});
function Counter(props: { count: number; label: string; padding: number }) {
  return <section><p>{props.count}</p><p>{props.label}</p><p>{props.padding}</p></section>;
}
export default Counter;
`;

test('cross-module compile exposes structured driver and descriptor metadata without changing keys', () => {
  const compiled = compileGeneratedElementCrossModuleIfAdmitted(SOURCE, FILE, {
    site: { tag: 'x-counter' },
    componentModules: null,
  });
  expect(compiled).not.toBeNull();
  expect(typeof compiled!.driverFactory).toBe('string');
  expect(compiled!.code).toContain(`${compiled!.driverFactory} as __oe_createElementClass`);
  expect(compiled!.descriptorProperties).toEqual([
    {
      name: 'count',
      attribute: 'count',
      reflect: true,
      type: 'number',
      defaultText: '0',
    },
    {
      name: 'label',
      attribute: 'label',
      reflect: false,
      type: 'string',
      defaultText: '"untitled"',
    },
    {
      name: 'padding',
      attribute: false,
      reflect: false,
      type: 'number',
      defaultText: '0',
    },
  ]);
  expect(Object.keys(compiled!)).not.toContain('driverFactory');
  expect(Object.keys(compiled!)).not.toContain('descriptorProperties');
});
