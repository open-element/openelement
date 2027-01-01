import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { compileGeneratedElementCrossModuleIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { buildGeneratedChunk } from './testlib/generated-claim-bundle.ts';
import { useGeneratedElementBrowser } from './testlib/generated-element-browser.ts';

const direct = 'createDirectLightElementClass as __oe_createElementClass';
const full = 'createGeneratedLightElementClassWithFeatures as __oe_createElementClass';
const withPage = useGeneratedElementBrowser();

type LightWindow = Window & {
  __oeLight: {
    Element: CustomElementConstructor & { __oeTag: string; observedAttributes: string[] };
    Other: CustomElementConstructor;
    stats: { connects: number; disconnects: number };
  };
};

function compile(
  body: string,
  config = "root: 'light', ssr: false",
  clientBundle = true,
  tag = 'oe-direct-light',
) {
  const source = `

    import { signal, onConnect, onError, useHost, provideContext } from '@openelement/element';
    import { connected } from './stats.ts';
    export const openElement = ({ ${config} });
    export default function Light${body}
  `;
  return compileGeneratedElementCrossModuleIfAdmitted(source, `app/components/${tag}.tsx`, {
    site: { tag },
    componentModules: null,
    clientBundle,
  })!.code;
}

test('only client-only light hosts without author channels use the direct recipe driver', () => {
  const basic = '() { return <p>ok</p>; }';
  expect(compile(basic, 'ssr: false')).toContain(direct);
  expect(
    compile('() { return <p ref={(el) => { if (el) el.tabIndex = 0; }}>hi</p>; }', 'ssr: false'),
  ).toContain(direct);
  expect(compile(basic, "root: 'light'")).toContain(
    'createDirectLightClient as __oe_createElementClass',
  );
  expect(compile(basic, undefined, false)).toContain('createGeneratedElementClassWithFeatures as');
  expect(compile(basic, 'ssr: false, formAssociated: true')).toContain(full);
  expect(compile('(props: {}) { return <p>hi</p>; }', 'ssr: false, properties: {}')).toContain(
    full,
  );
  expect(
    compile(
      '({label}: {label: string}) { return <p>{label}</p>; }',
      'ssr: false, properties: { label: { default: "" } }',
    ),
  ).toContain(full);
  for (const body of [
    '() { onConnect((env) => { env.states.add("ready"); }); return <p>ok</p>; }',
    '() { onError((env) => { connected(env.error); }); return <p>ok</p>; }',
    '() { const host = useHost(); return <p>ok</p>; }',
    '() { provideContext("theme", () => "dark"); return <p>ok</p>; }',
    '() { return <slot />; }',
    '() { const list = [1]; return <div>{list.map(n => <oe-child key={n} />)}</div>; }',
  ])
    expect(compile(body), body).toContain(full);
});

async function buildLight(contents: string, mixed = false) {
  const dir = mkdtempSync(join(tmpdir(), 'oe-direct-light-'));
  try {
    const code = compile(
      `() {
      const rows = signal([1]);
      onConnect(() => connected());
      return <section><button onClick={() => rows.value = [rows.value[0] + 1]}>next</button>
        ${contents}
      </section>;
    }`,
      "root: 'light', ssr: false, styles: ['./light.css']",
    );
    expect(code).toContain(direct);
    writeFileSync(join(dir, 'island.js'), code);
    writeFileSync(
      join(dir, 'light.css.ts'),
      `
      const sheet = new CSSStyleSheet();
      sheet.replaceSync('oe-direct-light button { color: rgb(7, 8, 9) }');
      export default sheet;
    `,
    );
    writeFileSync(
      join(dir, 'stats.ts'),
      `
      export const stats = { connects: 0, disconnects: 0 };
      export function connected() {
        stats.connects++;
        return () => stats.disconnects++;
      }
    `,
    );
    if (mixed) {
      const other = compile(
        '(props: {label:string}) { return <p>{props.label}</p>; }',
        'ssr: false, properties: { label: { default: "ready" } }',
        true,
        'oe-other-light',
      );
      expect(other).toContain(full);
      writeFileSync(join(dir, 'other.js'), other);
    }
    const entry = join(dir, 'entry.ts');
    writeFileSync(
      entry,
      `
      export { default as Element } from './island.js';
      export { stats } from './stats.ts';
      ${mixed ? "export { default as Other } from './other.js';" : ''}
    `,
    );
    return await buildGeneratedChunk(dir, entry, '__oeLight');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test.each([
  [
    'mount only',
    '<table><thead>{rows.value.map(n => <tr key={n}><td>{n}</td></tr>)}</thead></table>',
    false,
  ],
  [
    'row group claim',
    '<table><tbody>{rows.value.map(n => <tr key={n}><td>{n}</td></tr>)}</tbody></table>',
    true,
  ],
  ['claim', '<div>{rows.value.map(n => <b key={n}>{n}</b>)}</div>', true],
] as const)(
  'light %s preserves one setup, one stylesheet and fresh click listeners',
  async (_, contents, claim) => {
    const chunk = await buildLight(contents);
    const modules = Object.keys(chunk.modules);
    expect(modules.some((id) => id.endsWith('/compiled/runtime/props.ts'))).toBe(false);
    expect(modules.some((id) => id.endsWith('/generated-element/shell-class.ts'))).toBe(false);
    expect(chunk.code).not.toContain('OEIR_SHELL_ATTACH_SHADOW_FAILED');
    const evidence = await withPage(chunk.code, (page) =>
      page.evaluate(async () => {
        const { Element, stats } = (window as unknown as LightWindow).__oeLight;
        const host = document.createElement('oe-direct-light');
        document.body.append(host);
        document.documentElement.dataset.theme = 'dark';
        customElements.define(Element.__oeTag, Element);
        const first = host.querySelector('button')!;
        first.click();
        const read = () => host.querySelector('td,b')?.textContent;
        const afterFirst = read();
        host.remove();
        const retained = host.contains(first);
        first.click();
        document.body.append(host);
        const next = host.querySelector('button')!;
        const afterReconnect = read();
        next.click();
        document.documentElement.dataset.theme = 'light';
        await Promise.resolve();
        return {
          afterFirst,
          afterReconnect,
          afterClick: read(),
          retained,
          same: first === next,
          observed: Element.observedAttributes,
          shadow: !!host.shadowRoot,
          theme: host.dataset.theme,
          color: getComputedStyle(next).color,
          sheets: document.adoptedStyleSheets.length,
          stats,
        };
      }),
    );
    expect(evidence).toEqual({
      result: {
        afterFirst: '2',
        afterReconnect: '2',
        afterClick: '3',
        retained: claim,
        same: claim,
        observed: [],
        shadow: false,
        theme: 'light',
        color: 'rgb(7, 8, 9)',
        sheets: 1,
        stats: { connects: 2, disconnects: 1 },
      },
      pageErrors: [],
    });
  },
);

test('direct and property hosts share a page and refuse conflicting light roots before setup', async () => {
  const chunk = await buildLight('<b>{rows.value[0]}</b>', true);
  expect(Object.keys(chunk.modules).some((id) => id.endsWith('/compiled/runtime/props.ts'))).toBe(
    true,
  );
  const evidence = await withPage(chunk.code, (page) =>
    page.evaluate(() => {
      const { Element, Other, stats } = (window as unknown as LightWindow).__oeLight;
      customElements.define(Element.__oeTag, Element);
      customElements.define('oe-other-light', Other);
      const failures = [new Element(), new Other()].map((host) => {
        const root = host.attachShadow({ mode: 'open' });
        root.textContent = 'borrowed';
        try {
          (host as HTMLElement & { connectedCallback(): void }).connectedCallback();
          return null;
        } catch (error) {
          return [(error as { code: string }).code, root.textContent];
        }
      });
      const other = new Other();
      const host = new Element() as HTMLElement & { dispose(): void };
      document.body.append(host, other);
      other.setAttribute('label', 'changed');
      host.querySelector('button')!.click();
      const clicked = host.querySelector('b')!.textContent;
      host.dispose();
      host.remove();
      document.body.append(host);
      return {
        failures,
        stats,
        clicked,
        fresh: host.querySelector('b')!.textContent,
        other: other.textContent,
      };
    }),
  );
  expect(evidence).toEqual({
    result: {
      failures: Array(2).fill(['OEIR_SHELL_ROOT_MODE_MISMATCH', 'borrowed']),
      stats: { connects: 2, disconnects: 1 },
      clicked: '2',
      fresh: '1',
      other: 'changed',
    },
    pageErrors: [],
  });
});
