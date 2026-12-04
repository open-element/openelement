import { expect, test } from 'vitest';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';

const tag = 'oe-component-choice';
function compile(result: string, body = "const View = props.label === 'a' ? A : B;") {
  const source = `
function A() { return <span>A</span>; }
function B() { return <span>B</span>; }
export const openElement = { tag: '${tag}', hydrate: 'only', root: 'shadow', properties: { label: {} } };
export default function Counter(props: { label: string }) {
  ${body}
  return ${result};
}`;
  return compileGeneratedElementIfAdmitted(source, 'component-choice.tsx', {
    site: { tag, root: 'shadow' },
  });
}

test.each(['<View/>', '<button><View/></button>'])(
  'a local component choice is usable as %s',
  (result) => {
    const artifact = compile(result);
    expect(artifact?.code).toContain('const View =');
    expect(artifact?.code).toContain('A__mount');
    expect(artifact?.code).toContain('B__mount');
    expect(artifact?.ssrHostExport).toBeNull();
  },
);

test('an exhaustive lookup into an inline finite component map uses the same selection', () => {
  const artifact = compile(
    '<View/>',
    "const View = ({ 'b': B, a: A } as const)[props.label === 'a' ? 'a' : 'b'];",
  );
  expect(artifact?.code).toContain('const View =');
  expect(artifact?.code).toContain('A__mount');
  expect(artifact?.code).toContain('B__mount');
});

test.each([
  '({ a: A, b: B })[props.label]',
  "({ a: A, b: B })[props.label === 'a' ? 'a' : 'missing']",
  "({ a: A, get b() { return B; } })[props.label === 'a' ? 'a' : 'b']",
])('a component map with an unproved key or entry remains refused (%s)', (initializer) => {
  expect(() => compile('<View/>', `const View = ${initializer};`)).toThrow(
    /OEIR_LEAF_UNKNOWN_COMPONENT/,
  );
});

test('an opaque value read cannot observe the internal choice representation', () => {
  expect(() => compile('<button>{String(View)}<View/></button>')).toThrow(
    /OEC9042: a component choice may only be used as a JSX tag/,
  );
});

test('a same-name local does not become a reference to the module component', () => {
  expect(() =>
    compile(
      '<View/>',
      "const A = () => 'not a component'; const View = props.label === 'a' ? A : B;",
    ),
  ).toThrow(/OEIR_LEAF_UNKNOWN_COMPONENT/);
});
