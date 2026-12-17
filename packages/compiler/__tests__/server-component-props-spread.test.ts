import { loadPage, setupSuite, teardownSuite } from './server-component-composition-testlib.ts';
import { beforeAll, afterAll, expect, test } from 'vitest';
import { __t } from '../../element/src/server.ts';
import { compileServerComponentModule } from '../src/internal/compiler/semantic-core/server-component.ts';

beforeAll(setupSuite);
afterAll(teardownSuite);

const TERMS = `export function Terms(props: { product: string; finish: string; children?: string }) {
  return <p>{props.product} / {props.finish}{props.children}</p>;
}`;
const PAGE = `import { Terms } from './terms.tsx';
export function Page(props: { product: string; finish: string }) {
  return <main><Terms product={props.product} {...props} finish="override" /></main>;
}`;

function render(source: string) {
  const terms = compileServerComponentModule(TERMS, 'app/components/terms.tsx')!;
  const page = compileServerComponentModule(source, 'app/routes/index.tsx', {
    resolveModule: (specifier) => (specifier === './terms.tsx' ? TERMS : undefined),
  })!;
  return loadPage(page.code, terms.code);
}

test('spreads ordinary server child props in authored order and escapes their values', async () => {
  const page = await render(PAGE);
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

test('spreads one scoped member read and copies only its own enumerable props', async () => {
  const member = `import { Terms } from './terms.tsx';
export function Page(props: { child: { product: string; finish: string } }) {
  return <Terms {...props.child} />;
}`;
  const child = Object.create({ children: '<b>inherited</b>' });
  Object.assign(child, { product: 'order', finish: 'mesh' });
  let reads = 0;
  expect(
    (await render(member))({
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
  expect((await render(local))({ child })).toBe('<p>order / mesh</p>');
  const opaque = member.replace('props.child}', 'readChild()}');
  expect(() => render(opaque)).toThrow(/app\/routes\/index\.tsx:3:17 - error OEC9011/);
});

test('a spread cannot supply raw SSR children, but authored children still override it', async () => {
  const input = { product: 'order', finish: 'mesh', children: '<b>unowned</b>' };
  const page = await render(PAGE);
  expect(() => page(input)).toThrow(
    /app\/routes\/index\.tsx:3:17 - OEIR_LEAF_UNSUPPORTED_CHILDREN/,
  );
  const withChildren = PAGE.replace(
    'finish="override" />',
    'finish="override"><i>owned</i></Terms>',
  );
  expect((await render(withChildren))(input)).toBe(
    '<main><p>order / override<i>owned</i></p></main>',
  );
});

test('spread diagnostics and static props preserve hostile data without raw script delimiters', async () => {
  const value = '</script><script>throw 1</script>\u2028\u2029';
  const file = `app/*/${value}/index.tsx`;
  const source = PAGE.replace('"override"', `{${JSON.stringify(value)}}`);
  const { code } = compileServerComponentModule(source, file, {
    resolveModule: (specifier) => (specifier === './terms.tsx' ? TERMS : undefined),
  })!;
  expect(code).not.toMatch(/<\/script>|[\u2028\u2029]/i);
  const terms = compileServerComponentModule(TERMS, 'app/components/terms.tsx')!;
  const page = await loadPage(code, terms.code);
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
