import ts from 'typescript';
import { expect, test } from 'vitest';
import { __h, __t } from '../../element/src/server.ts';
import { compileServerComponentModule } from '../src/internal/compiler/semantic-core/server-component.ts';

const TERMS = `export function Terms(props: { product: string; finish: string; children?: string }) {
  return <p>{props.product} / {props.finish}{props.children}</p>;
}`;
const PAGE = `import { Terms } from './terms.tsx';
export function Page(props: { product: string; finish: string }) {
  return <main><Terms product={props.product} {...props} finish="override" /></main>;
}`;

function evaluate(
  code: string,
  imports: Record<string, object>,
): Record<string, (props: unknown) => string> {
  const js = ts.transpileModule(code, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports: Record<string, (props: unknown) => string> = {};
  Function(
    'exports',
    'require',
    js,
  )(exports, (specifier: string) =>
    specifier === '@openelement/element/server' ? { __h, __t } : imports[specifier],
  );
  return exports;
}

function render(source: string) {
  const terms = compileServerComponentModule(TERMS, 'app/components/terms.tsx')!;
  const page = compileServerComponentModule(source, 'app/routes/index.tsx', {
    resolveModule: (specifier) => (specifier === './terms.tsx' ? TERMS : undefined),
  })!;
  return evaluate(page.code, { './terms.tsx': evaluate(terms.code, {}) }).Page!;
}

test('spreads ordinary server child props in authored order and escapes their values', () => {
  const page = render(PAGE);
  const reads: string[] = [];
  let productReads = 0;
  const props = {
    get product() {
      reads.push('product');
      return productReads++ === 0 ? 'overridden' : '<order>';
    },
    get finish() {
      reads.push('finish');
      return 'also overridden';
    },
  };
  expect(page(props)).toBe('<main><p>&lt;order&gt; / override</p></main>');
  expect(reads).toEqual(['product', 'product', 'finish']);
});

test('spreads one scoped member read and copies only its own enumerable props', () => {
  const member = `import { Terms } from './terms.tsx';
export function Page(props: { child: { product: string; finish: string } }) {
  return <Terms {...props.child} />;
}`;
  const child = Object.create({ children: '<b>inherited</b>' });
  Object.assign(child, { product: 'order', finish: 'mesh' });
  let reads = 0;
  expect(
    render(member)({
      get child() {
        reads++;
        return child;
      },
    }),
  ).toBe('<p>order / mesh</p>');
  expect(reads).toBe(1);
  const local = member.replace(
    'return <Terms {...props.child}',
    'const scoped = props; return <Terms {...scoped.child}',
  );
  expect(render(local)({ child })).toBe('<p>order / mesh</p>');
  const opaque = member.replace('props.child}', 'readChild()}');
  expect(() => render(opaque)).toThrow(/app\/routes\/index\.tsx:3:17 - error OEC9011/);
});

test('a spread cannot supply raw SSR children, but authored children still override it', () => {
  const input = { product: 'order', finish: 'mesh', children: '<b>unowned</b>' };
  expect(() => render(PAGE)(input)).toThrow(
    /app\/routes\/index\.tsx:3:17 - OEIR_LEAF_UNSUPPORTED_CHILDREN/,
  );
  const withChildren = PAGE.replace(
    'finish="override" />',
    'finish="override"><i>owned</i></Terms>',
  );
  expect(render(withChildren)(input)).toBe('<main><p>order / override<i>owned</i></p></main>');
});

test('spread diagnostics and static props preserve hostile data without raw script delimiters', () => {
  const value = '</script><script>throw 1</script>\u2028\u2029';
  const file = `app/*/${value}/index.tsx`;
  const source = PAGE.replace('"override"', `{${JSON.stringify(value)}}`);
  const { code } = compileServerComponentModule(source, file, {
    resolveModule: (specifier) => (specifier === './terms.tsx' ? TERMS : undefined),
  })!;
  expect(code).not.toMatch(/<\/script>|[\u2028\u2029]/i);
  const terms = compileServerComponentModule(TERMS, 'app/components/terms.tsx')!;
  const page = evaluate(code, { './terms.tsx': evaluate(terms.code, {}) }).Page!;
  expect(page({ product: 'order' })).toBe(`<main><p>order / ${__t(value)}</p></main>`);
  expect(() => page({ children: 'unowned' })).toThrow(
    `${file}:3:17 - OEIR_LEAF_UNSUPPORTED_CHILDREN`,
  );
});

test('raw DOM spreads keep the authored server diagnostic', () => {
  const raw = PAGE.replace(
    '<Terms product={props.product} {...props} finish="override" />',
    '<div {...props}/>',
  );
  expect(() => render(raw)).toThrow(/app\/routes\/index\.tsx:3:21 - error OEC9011/);
});
