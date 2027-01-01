/**
 * Server function component artifact assertions.
 *
 * The payload contract for the server-only TSX lane (owner ruling): the
 * compiled artifact is a pure TS/JS constructor function — NOT a Part Program,
 * NOT an element class, NOT a client module. Three artifact-level assertions
 * pin the zeros, plus the emission shapes the payload design names:
 *
 *   - zero Part Program: the generated module constructs no Part Program
 *     (no `__partProgram`, no program JSON, no Part/Block vocabulary);
 *   - zero registration: it never touches the SSR registry or the island
 *     config surface (no `customElements.define`, no sidecar helper call);
 *   - zero client: its import set carries no client-graph entry (the element
 *     root barrel, client-only) — the module imports the server helpers only.
 *
 * Emission shapes: static attributes are compile-time literals; dynamic text
 * rides `__t`; nested @element compiled hosts ride `__ssr` (with the
 * host-admitted tag set); nested server function components compose by direct
 * function calls resolved from the authored imports at compile time; islands
 * and foreign custom hosts emit their tag as-is.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, onTestFinished, test } from 'vitest';
import { compiledElementPlugin } from '../src/compiler.ts';
import {
  ConstructorEmitter,
  compileServerComponentModule,
  compileServerComponentIfAdmitted,
} from '../src/internal/compiler/semantic-core/server-component.ts';
import {
  CompiledElementError,
  failAt,
} from '../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import { analyzeModuleSemantics } from '../src/internal/compiler/semantic-core/module-analysis.ts';
import { typescriptParser } from '../src/internal/compiler/semantic-core/parse-module.ts';
import type { Lowering } from '../src/internal/compiler/semantic-core/lower-program-core.ts';

const FILE = '/proj/app/server/card.tsx';

function compile(source: string, options = {}): ReturnType<typeof compileServerComponentModule> {
  return compileServerComponentModule(source, FILE, options);
}

/** The module the payload design's own example compiles to. */
const CARD = `
export function Card(props: { name: string }) {
  return <article class="card"><h2>{props.name}</h2></article>;
}
`;

describe('artifact: the generative constructor shape', () => {
  test('a component compiles to a pure function whose body is __h/__t code', () => {
    const result = compile(CARD);
    expect(result).not.toBeNull();
    expect(result!.components).toEqual(['Card']);
    expect(result!.code).toContain('export function Card(props: { name: string })');
    expect(result!.code).toContain('__h("article", { "class": "card" }');
    expect(result!.code).toContain('__h("h2", void 0');
    expect(result!.code).toContain('__t(props.name)');
    // The JSX is gone from the artifact: the constructor is generated code.
    expect(result!.code).not.toContain('<article');
  });

  test('static attribute values are compile-time literalized', () => {
    const result = compile(`
      export function Card(props: { id: string }) {
        return <a href="/docs/intro" data-index={7} hidden id={props.id}>x</a>;
      }
    `);
    expect(result!.code).toContain('"href": "/docs/intro"');
    // Attribute values are attribute-shaped: a numeric literal serializes as
    // its attribute text, a bare attribute as the empty value.
    expect(result!.code).toContain('"data-index": "7"');
    expect(result!.code).toContain('"hidden": ""');
    expect(result!.code).toContain('"id": props.id');
  });

  test('each Block maps plain item tags to literals while __t still reads the item', () => {
    const result = compile(`
      export function List(props: { rows: Array<{ id: string; label: string }> }) {
        return <ul>{props.rows.map((row) => <li key={row.id}>{row.label}</li>)}</ul>;
      }
    `);
    expect(result!.code).toContain('props.rows.map((item) =>');
    expect(result!.code).toContain(
      String.raw`"\u003Cli\u003E" + __t(item.label) + "\u003C/li\u003E"`,
    );
  });

  test('nested prop-array maps lower through the row context', async () => {
    const dir = serverDirectory();
    const result = compile(`
      export function Sidebar(props: {
        groups: Array<{
          group: string;
          items: Array<{ href: string; label: string; current?: string }>;
        }>;
      }) {
        return (
          <nav aria-label="Documentation">
            {props.groups.map((group) => (
              <section key={group.group} class="group">
                <p>{group.group}</p>
                {group.items.map((item) => (
                  <a key={item.href} href={item.href} aria-current={item.current}>
                    {item.label}
                  </a>
                ))}
              </section>
            ))}
          </nav>
        );
      }
    `)!;
    expect(result.code).toContain('item.items.map((item) =>');
    const { Sidebar } = await loadArtifact(dir, result.code);
    expect(
      Sidebar({
        groups: [
          {
            group: 'Start',
            items: [
              { href: '/a', label: 'A', current: 'page' },
              { href: '/b', label: 'B' },
            ],
          },
        ],
      }),
    ).toBe(
      '<nav aria-label="Documentation"><section class="group"><p>Start</p>' +
        '<a href="/a" aria-current="page">A</a><a href="/b">B</a></section></nav>',
    );
  });

  test('per-item attribute slots ([name, itemField]) reach the constructor', () => {
    // The class lane's serializers resolve `iattrs` from the current item
    // (`itemAttributeEmission`); a server function page carries the same
    // slots through the constructor, or a list row silently loses every
    // attribute the item supplies (the 404 hub's link hrefs regressed this
    // way before the emitter read `node.iattrs`).
    const result = compile(`
      export function List(props: { rows: Array<{ href: string; label: string }> }) {
        return (
          <nav>
            {props.rows.map((row) => (
              <a key={row.href} href={row.href}>{row.label}</a>
            ))}
          </nav>
        );
      }
    `);
    expect(result!.code).toContain('"href": item.href');
    expect(result!.code).toContain('__h("a",');
    expect(result!.code).toContain('__t(item.label)');
  });

  test('when Blocks compile to conditional constructor expressions', () => {
    const result = compile(`
      export function Badge(props: { loading: boolean }) {
        return <div>{props.loading ? <span>saving</span> : <span>idle</span>}</div>;
      }
    `);
    expect(result!.code).toContain('props.loading');
    expect(result!.code).toContain('__h("span", void 0, [__t("saving")])');
    expect(result!.code).toContain('__h("span", void 0, [__t("idle")])');
  });

  test('inline conditional classes keep the authored condition text', () => {
    const result = compile(`
      export function Badge(props: { active: boolean }) {
        return <div class={props.active ? 'on' : 'off'}>x</div>;
      }
    `);
    expect(result!.code).toContain("(props.active ? 'on' : 'off')");
  });

  test('nested server function components compose by direct function call', () => {
    const result = compile(
      `
      import { Shell } from './shell.tsx';

      export function Page(props: { title: string }) {
        return <Shell title={props.title}><p>body</p></Shell>;
      }
    `,
      {
        resolveModule: (specifier) =>
          specifier === './shell.tsx'
            ? `export function Shell(props: { title: string; children?: string }) {
                 return <div class="shell"><h1>{props.title}</h1>{props.children}</div>;
               }`
            : undefined,
      },
    );
    expect(result!.code).toContain("import { Shell } from './shell.tsx';");
    expect(result!.code).toContain('Shell({');
    expect(result!.code).toContain('"title": props.title');
    expect(result!.code).toContain('__h("p", void 0, [__t("body")])');
    // Children compose through the children prop as final HTML.
    expect(result!.code).toContain('"children": [');
  });

  test('nested server component props admit pure prop expressions and local setup consts', () => {
    const result = compile(
      `
      import { Badge } from './badge.tsx';

      export function Page(props: { active: boolean; label: string }) {
        const text = props.active ? props.label : 'off';
        return <Badge active={props.active} label={text} caption={props.active ? 'on' : 'off'} />;
      }
    `,
      {
        resolveModule: (specifier) =>
          specifier === './badge.tsx'
            ? `export function Badge(props: { active: boolean; label: string; caption: string }) {
                 return <span>{props.label}{props.caption}</span>;
               }`
            : undefined,
      },
    );
    expect(result!.code).toContain('Badge({');
    expect(result!.code).toContain('"active": props.active');
    expect(result!.code).toContain('"label": text');
    expect(result!.code).toContain(`"caption": props.active ? 'on' : 'off'`);
  });

  test('an unresolvable nested component import is a coded rejection', () => {
    expect(() =>
      compile(
        `
        import { Missing } from './missing.tsx';
        export function Page(props: { title: string }) {
          return <Missing title={props.title} />;
        }
      `,
        { resolveModule: () => undefined },
      ),
    ).toThrow(CompiledElementError);
  });

  test('a nested @element compiled host rides __ssr when the build admits the tag', () => {
    const result = compile(
      `
      export function Page(props: { name: string }) {
        return <oe-panel name={props.name}></oe-panel>;
      }
    `,
      { compiledTags: ['oe-panel'] },
    );
    expect(result!.code).toContain('__ssr("oe-panel", {');
    expect(result!.code).toContain('"name": props.name');
  });

  test('empty attributes are omitted only for __h, including around a compiled host', () => {
    const result = compile('export function Page() { return <main><oe-panel /></main>; }', {
      compiledTags: ['oe-panel'],
    });
    expect(result!.code).toContain('__h("main", void 0, [__ssr("oe-panel", { })])');
  });

  test('an admitted __ssr host keeps its children as the authored-order composition record', () => {
    // The compiled children channel: a child-bearing admitted host emits
    // [slotName, html] pairs — the static `slot` attribute when present, ''
    // for the default slot — so the runtime delivers the form the host's own
    // root mode takes (light: slot projections; shadow: light DOM after the
    // DSD template), never dropping the children.
    const result = compile(
      `
      export function Page(undefined: { name: string }) {
        return (
          <oe-panel name={undefined.name}>
            <h2 slot="title">Title</h2>
            <p>body</p>
          </oe-panel>
        );
      }
    `,
      { compiledTags: ['oe-panel'] },
    );
    expect(result!.code).toContain('__ssr("oe-panel", { "name": undefined.name }, void 0, {');
    expect(result!.code).toContain('["title", __h("h2", { "slot": "title" }');
    expect(result!.code).toContain('[\'\', __h("p"');
  });

  test('a childless admitted __ssr host keeps the two-argument call (byte-identical)', () => {
    const result = compile(
      `
      export function Page(props: { name: string }) {
        return <oe-panel name={props.name}></oe-panel>;
      }
    `,
      { compiledTags: ['oe-panel'] },
    );
    expect(result!.code).not.toContain('groups');
    expect(result!.code).toContain('__ssr("oe-panel", { "name": props.name })');
  });

  test('an island (unadmitted custom host) emits its tag as-is through __h', () => {
    const result = compile(`
      export function Page(props: { query: string }) {
        return <open-search query={props.query}></open-search>;
      }
    `);
    expect(result!.code).toContain('__h("open-search"');
    expect(result!.code).toContain('"query": props.query');
    expect(result!.code).not.toContain('__ssr');
  });
});

describe('artifact: the three zeros', () => {
  test('zero Part Program: the generated module constructs no Part Program', () => {
    const result = compile(`
      export function Card(props: { name: string }) {
        return <article class="card">{props.name}</article>;
      }
    `);
    const code = result!.code;
    expect(code).not.toContain('__partProgram');
    expect(code).not.toContain('PART_PROGRAM_VERSION');
    expect(code).not.toContain('parts');
    expect(code).not.toContain('observedAttributes');
  });

  test('zero registration: the generated module never touches a registry', () => {
    const result = compile(`
      export function Card(props: { name: string }) {
        return <article>{props.name}</article>;
      }
    `);
    const code = result!.code;
    expect(code).not.toContain('customElements');
    expect(code).not.toContain('.define(');
    expect(code).not.toContain('@element');
  });

  test('zero client: the generated import set carries no client-graph entry', () => {
    const result = compile(`
      import type { TrustedHtml } from '@openelement/element';
      export function Card(props: { body: TrustedHtml }) {
        return <div trustedHtml innerHTML={props.body}></div>;
      }
    `);
    const code = result!.code;
    expect(code).toContain("from '@openelement/element/internal/server'");
    // The client barrel installs the hydration machinery; the server
    // constructor surface must never pull it. (Type-only authored imports are
    // copied verbatim and erase at runtime — drop them before the check.)
    const runtimeImports = code
      .split('\n')
      .filter((line) => line.startsWith('import ') && !line.startsWith('import type '));
    expect(
      runtimeImports.filter((line) => !line.includes('@openelement/element/internal/server')),
    ).toEqual([]);
    expect(code).toContain("import type { TrustedHtml } from '@openelement/element';");
  });
});

describe('discovery: analyzeModuleSemantics recognizes server function components', () => {
  test('an exported function returning JSX is a server function component fact', () => {
    const facts = analyzeModuleSemantics(CARD, FILE);
    expect(facts.serverFunctionComponents).toEqual(['Card']);
  });

  test('exported arrows and default JSX functions contribute their declaration names', () => {
    const facts = analyzeModuleSemantics(
      `
      export const Icon = (props: { name: string }) => <i>{props.name}</i>;
      export function helper(props: { name: string }) { return props.name; }
      export default function Page() {
        return <div>page</div>;
      }
      function local() { return <div>local</div>; }
    `,
      FILE,
    );
    expect(facts.serverFunctionComponents).toEqual(['Icon', 'Page']);
  });

  test('the default constructor preserves its ESM name and composes through an import alias', () => {
    const terms = `export default function Terms(props: { product: string }) {
      return <p>{props.product}</p>;
    }`;
    const producer = compile(terms);
    expect(producer?.code).toContain('export default function Terms(');
    const consumer = compile(
      `
      import { default as Policy } from './terms.tsx';
      export function Card() { return <main><Policy product="sample" /></main>; }
    `,
      { resolveModule: (specifier: string) => (specifier === './terms.tsx' ? terms : undefined) },
    );
    expect(consumer?.code).toContain("import { default as Policy } from './terms.tsx'");
    expect(consumer?.code).toContain('Policy({');
  });

  test.each([
    "export const openElement = ({ root: 'shadow' });",
    "export const openElement = { root: 'shadow' };",
  ])('keeps generated element defaults in their site lane (%s)', (policy) => {
    const source = `${policy}\nexport default function Native() { return <aside/>; }`;
    expect(analyzeModuleSemantics(source, FILE).serverFunctionComponents).toEqual([]);
    expect(compileServerComponentIfAdmitted(source, FILE)).toBeNull();
  });

  test('a module without JSX-returning exports carries no component facts', () => {
    const facts = analyzeModuleSemantics(
      `export function helper(props: { name: string }) { return props.name; }`,
      FILE,
    );
    expect(facts.serverFunctionComponents).toEqual([]);
  });

  test('the compiled entry admits exactly the discovered functions', () => {
    const result = compile(`
      export const Icon = (props: { name: string }) => <i>{props.name}</i>;
      export function Card(props: { name: string }) {
        return <article>{props.name}</article>;
      }
      export function helper(props: { name: string }) { return props.name; }
    `);
    expect(result!.components).toEqual(['Card', 'Icon']);
  });
});

describe('admission: the shared walk is the one semantic authority', () => {
  test('a local value compiles as a declaration with an escaped text read', () => {
    const result = compile(`
      export function Card(props: { name: string }) {
        const loud = props.name.toUpperCase();
        return <p>{loud}</p>;
      }
    `);
    expect(result.code).toContain('const loud = props.name.toUpperCase();');
    expect(result.code).toContain('__t(loud)');
  });

  test('the server evaluates guards and locals in authored order and escapes text', async () => {
    const result = compile(`
      export function Quote(props: { blocked: boolean; explain: boolean; price: number; note: string }) {
        if (props.blocked && props.explain) return 'Order <blocked>';
        const total = props.price * 2;
        const note = props.note;
        return <p>{total}/{note}</p>;
      }
    `);
    const dir = serverDirectory();
    const { Quote } = (await loadArtifact(dir, result.code)) as {
      Quote: (props: { blocked: boolean; explain: boolean; price: number; note: string }) => string;
    };
    const reads: string[] = [];
    const props = {
      blocked: true,
      get explain() {
        reads.push('explain');
        return true;
      },
      get price() {
        reads.push('price');
        return 6;
      },
      get note() {
        reads.push('note');
        return '<quote>';
      },
    };
    expect(Quote(props)).toBe('Order &lt;blocked&gt;');
    expect(reads.splice(0)).toEqual(['explain']);
    props.blocked = false;
    expect(Quote(props)).toBe('<p>12/&lt;quote&gt;</p>');
    expect(reads).toEqual(['price', 'note']);
  });

  test('raw-text tags are rejected by the same shared sink rule', () => {
    expect(() =>
      compile(`
        export function Card(props: { name: string }) {
          return <div><script>{props.name}</script></div>;
        }
      `),
    ).toThrow(CompiledElementError);
  });

  test('the reserved helper names cannot be shadowed by module bindings', () => {
    expect(() =>
      compile(`
        const __h = (x: string) => x;
        export function Card(props: { name: string }) {
          return <article>{props.name}</article>;
        }
      `),
    ).toThrow(CompiledElementError);
  });
});

function serverDirectory() {
  const dir = mkdtempSync(join(import.meta.dirname, '.tmp-server-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function loadArtifact(dir: string, code: string) {
  const file = join(dir, 'render.ts');
  writeFileSync(file, code);
  return import(pathToFileURL(file).href);
}

function projectServerFixture(dir: string, source: string) {
  const file = join(dir, 'page.tsx');
  writeFileSync(file, source);
  writeFileSync(
    join(dir, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: { strict: true, noEmit: true, jsx: 'preserve' },
      files: ['page.tsx'],
    }),
  );
  return compiledElementPlugin().api.openElementProject.compileServerComponent(
    source,
    'page.tsx',
    file,
    {},
    { root: dir },
  );
}

test.each(['<User>', ''])(
  'a static generic call preserves its server constructor and props %s',
  async (typeArguments) => {
    const dir = serverDirectory();
    const source = [
      'type User = { name: string };',
      'export const calls: string[] = [];',
      "function select() { calls.push('select'); return { get row() { calls.push('row'); return { name: '<Ada>' }; } }; }",
      'export function Page() { const selected = select(); return <Table' +
        typeArguments +
        ' {...selected} />; }',
      'export function Table<T extends User>(props: { row?: T }) { return <p>{props.row?.name}</p>; }',
    ].join('\n');
    const result = projectServerFixture(dir, source);
    expect(result.code).toContain('function Table<T extends User>(props: { row?: T })');
    const { Page, Table, calls } = (await loadArtifact(dir, result.code)) as {
      Page: () => string;
      Table: (props: { row?: { name: string } }) => string;
      calls: string[];
    };
    expect(Page()).toBe('<p>&lt;Ada&gt;</p>');
    expect(Table({})).toBe('<p></p>');
    expect(calls).toEqual(['select', 'row']);
  },
);

test('inferred loader results retain lazy nested branches and escaped list expressions', async () => {
  const dir = serverDirectory();
  const result = projectServerFixture(
    dir,
    `
      async function load() {
        const hidden = false;
        return { hidden, converted: false, rows: [{ id: '1', channel: '', status: '' }] };
      }
      export function Page(props: Awaited<ReturnType<typeof load>>) {
        return <main>
          {props.hidden ? null : props.converted ? <b>Closed</b> : <i>Open</i>}
          <slot></slot><ul>{props.rows.map(l => <li key={l.id}>{l.channel + ' · ' + (l.status === '' ? 'Unknown' : l.status)}</li>)}</ul>
        </main>;
      }`,
  );
  const { Page } = await loadArtifact(dir, result.code);
  expect(
    Page({
      hidden: true,
      get converted() {
        throw Error('unused');
      },
      rows: [],
    }),
  ).toBe('<main><slot></slot><ul></ul></main>');
  expect(
    Page({ hidden: false, converted: false, rows: [{ id: '1', channel: '<a>', status: '' }] }),
  ).toBe('<main><i>Open</i><slot></slot><ul><li>&lt;a&gt; · Unknown</li></ul></main>');
});

test('optional server lists and row reads keep their short-circuit boundaries', async () => {
  const dir = serverDirectory();
  const result = compile(`
      export function Page(p: { rows?: Array<{id: string; label: string} | null> }) {
        return <ul>{p.rows?.map(row => <li key={row?.id} title={row?.label}>{row?.label}</li>)}</ul>;
      }
      export function Nested(p: { rows: Array<{id: string; label: string} | null> }) {
        return <ul>{p?.rows.map?.(row => <li key={row?.id}>{row?.label ?? 'empty'}</li>)}</ul>;
      }
      export function Grouped(p: { rows: Array<{id: string}> }) {
        return <ul>{(p?.rows).map(row => <li key={row.id}>{row.id}</li>)}</ul>;
      }
    `)!;
  const { Page, Nested, Grouped } = await loadArtifact(dir, result.code);
  expect(Page({})).toBe('<ul></ul>');
  expect(Nested(null)).toBe('<ul></ul>');
  expect(Nested({ rows: {} })).toBe('<ul></ul>');
  expect(Nested({ rows: [null] })).toBe('<ul><li>empty</li></ul>');
  expect(() => Nested({})).toThrow(TypeError);
  expect(() => Grouped(null)).toThrow(TypeError);
  expect(Page({ rows: [null, { id: '1', label: '<x>' }] })).toBe(
    '<ul><li></li><li title="&lt;x&gt;">&lt;x&gt;</li></ul>',
  );
});

test('a generic type parameter unused by the server props needs no runtime carrier', async () => {
  const dir = serverDirectory();
  const result = projectServerFixture(
    dir,
    'export function Card<T>(props: { label: string }) { return <p>{props.label}</p>; }',
  );
  expect(result.code).toContain('function Card<T>(props: { label: string })');
  expect(result.code).toContain('__t(props.label)');
  const { Card } = (await loadArtifact(dir, result.code)) as {
    Card: <_T>(props: { label: string }) => string;
  };
  expect(Card<number>({ label: '<Ada>' })).toBe('<p>&lt;Ada&gt;</p>');
});

test.each([
  [
    "function load(){return {['label']:'text'}}; export function Page(p: ReturnType<typeof load>){return <p>{p.label}</p>}",
    /OEC9032: the server props type needs statically named properties/u,
  ],
  [
    "function load(){return {get label(){return 'text'}}}; export function Page(p: ReturnType<typeof load>){return <p>{p.label}</p>}",
    /OEC9032: the server props type needs statically named properties/u,
  ],
  ...["(row = { id: 'fallback' })", '(...row)', 'async row'].map((parameter): [string, RegExp] => [
    `export function Page(p: {rows: Array<{id:string}>}){return <ul>{p.rows.map(${parameter} => <li key={row.id}>{row.id}</li>)}</ul>}`,
    /OEC9013: list mapper must be a synchronous arrow with one named parameter and no default or rest binding/u,
  ]),
  [
    "const item = {label:'outer'}; export function Page(p: {rows: Array<{id:string}>}){return <ul>{p.rows.map(l => <li key={l.id}>{l.id + item.label}</li>)}</ul>}",
    /OEC9013: item text can use l\.<field> and primitive literals, combined with \+, \?\?, ===, !== or a ternary expression/u,
  ],
  [
    'export function Page(p: {show:boolean, rows: Array<{id:string}>}){return <main>{p.show ? <ul>{p.rows.map(l => <li key={l.id}>{l.id}</li>)}</ul> : null}</main>}',
    /OEC9012: nested list mappings and other calls are unsupported in conditional branch children/u,
  ],
  [
    'export function Page<T>(props: { label: T }) { return <p>{props.label}</p>; }',
    /OEC9032: the TypeScript project cannot determine a server runtime type for props member "label"/u,
  ],
  [
    'export function Table<T extends string>(props: { label: T }) { return <p>{props.label}</p>; }\n' +
      "export function Page() { const Table = () => 'local'; return <Table />; }",
    /OEC9032: <Table> is not a server function component/u,
  ],
  [
    'export function Table<T extends string>(props: { label: T }) { return <p>{props.label}</p>; }\n' +
      'export function Page() { return <Table<number> label={1} />; }',
    /OEC9032: the TypeScript project rejected this component signature: Type 'number' does not satisfy the constraint 'string'/u,
  ],
  [
    'export function Page(props: { item: { value: string | object } }) { return <p>{props.item.value}</p>; }',
    /OEC9013: unsupported dynamic expression/u,
  ],
])('a project server component preserves unsupported runtime facts', (source, expected) => {
  const dir = serverDirectory();
  expect(() => projectServerFixture(dir, source)).toThrow(expected);
});

/** One emitter over a lowering-shaped source tree, with a real fail closure. */
function emitterOf(lowering: { parts?: unknown[] }): ConstructorEmitter {
  const { sourceFile } = typescriptParser.parseModule(
    'export const probe = 1;\n',
    '/proj/probe.tsx',
  );
  return new ConstructorEmitter(
    sourceFile,
    {
      parts: [],
      componentCalls: new Map(),
      ssrCalls: new Set(),
      ...lowering,
    } as unknown as Lowering,
    'props',
    failAt(sourceFile),
  );
}

/**
 * The codegen identifier boundary (retained from 953f190dd, unchanged by the
 * literal-emitter revert): every lowering-produced name the emitter splices
 * into an identifier position must be a plain ES identifier; anything else
 * fails the compile CLOSED with OEC9032 instead of leaving its slot.
 */
describe('the codegen identifier boundary fails closed', () => {
  test('a non-identifier sink name is rejected, not emitted', () => {
    const emitter = emitterOf({ parts: [{ k: 'text', signal: 'name; globalThis.pwned = 1' }] });
    let thrown: unknown;
    try {
      emitter.emit({ k: 'part', index: 0 });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(CompiledElementError);
    expect(
      (thrown as CompiledElementError).diagnostics.map((diagnostic) => diagnostic.code),
    ).toEqual(['OEC9032']);
  });

  test('a legitimate identifier emits the expected member access', () => {
    const emitter = emitterOf({ parts: [{ k: 'text', signal: 'label' }] });
    expect(emitter.emit({ k: 'part', index: 0 })).toBe('__t(props.label)');
  });
});
