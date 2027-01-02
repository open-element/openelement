import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { OpenElementError } from '@openelement/protocol/errors';
import { compileComponent, compileServerModule } from '../src/index.ts';
import { importCompiledModules, renderComponentSsr, stripCssImports } from './helpers/ssr-eval.ts';

const templatesDir = fileURLToPath(new URL('../../create/templates/app/', import.meta.url));

function readTemplate(relative: string): string {
  return readFileSync(path.join(templatesDir, relative), 'utf8');
}

function expectOpenElementError(run: () => unknown, code: string): OpenElementError {
  let thrown: unknown;
  try {
    run();
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(OpenElementError);
  const error = thrown as OpenElementError;
  expect(error.code).toBe(code);
  return error;
}

describe('starter template SSR output', () => {
  test('compiles real starter route, shell, counter and timer templates', async () => {
    const myCounterSource = readTemplate('components/my-counter.tsx.tmpl');
    const liveTimerSource = readTemplate('components/live-timer.tsx.tmpl');
    const siteShellSource = readTemplate('components/site-shell.tsx.tmpl');
    const homeRouteSource = readTemplate('routes/index.tsx.tmpl');

    const myCounter = compileComponent(myCounterSource, {
      filePath: 'app/components/my-counter.tsx',
    });
    expect(myCounter.liveness).toBe('live');
    expect(myCounter.tag).toBe('my-counter');
    expect(myCounter.cssImports).toEqual(['./my-counter.css']);
    expect(myCounter.clientCode).toContain('import "./my-counter.css"');
    expect(myCounter.clientCode).toContain('const _t0 = tpl(');
    expect(myCounter.clientCode).toContain('ref, signal');
    expect(myCounter.clientCode).not.toContain('blk');
    expect(myCounter.clientCode).not.toContain('each');
    expect(myCounter.clientCode).not.toContain('setHtml');
    expect(myCounter.clientCode).not.toContain('useContext');
    expect(myCounter.clientCode).not.toContain('useFormInternals');

    const liveTimer = compileComponent(liveTimerSource, {
      filePath: 'app/components/live-timer.tsx',
    });
    expect(liveTimer.liveness).toBe('live');
    expect(liveTimer.ssrCode).toContain('const __ssrEffect = () => () => {};');

    const siteShell = compileComponent(siteShellSource, {
      filePath: 'app/components/site-shell.tsx',
    });
    expect(siteShell.liveness).toBe('static');
    expect(siteShell.rootMode).toBe('light');
    expect(siteShell.props.map((prop) => prop.name)).toEqual(['currentPath', 'children']);

    const route = compileServerModule(homeRouteSource, {
      filePath: 'app/routes/index.tsx',
      resolveImport(specifier) {
        if (specifier === '../components/my-counter') {
          return {
            kind: 'live',
            tag: 'my-counter',
            moduleId: './my-counter.ssr.mjs',
            ssrExport: 'MyCounter__ssr',
          };
        }
        if (specifier === '../components/live-timer') {
          return {
            kind: 'live',
            tag: 'live-timer',
            moduleId: './live-timer.ssr.mjs',
            ssrExport: 'LiveTimer__ssr',
          };
        }
        if (specifier === '../components/site-shell') {
          return {
            kind: 'static',
            moduleId: './site-shell.ssr.mjs',
            ssrExport: 'SiteShell',
          };
        }
        return null;
      },
    });

    const module = await importCompiledModules(
      {
        'my-counter.ssr.mjs': stripCssImports(myCounter.ssrCode),
        'live-timer.ssr.mjs': stripCssImports(liveTimer.ssrCode),
        'site-shell.ssr.mjs': stripCssImports(siteShell.ssrCode),
        'index.ssr.mjs': stripCssImports(route.code),
      },
      'index.ssr.mjs',
    );
    const html = String((module.default as () => unknown)());
    expect(html).toContain('<my-counter data-oe-ssr="" data-oe-activate="load"');
    expect(html).toContain('aria-label="Decrease count"');
    expect(html).toContain('aria-label="Increase count"');
    expect(html).toContain('aria-label="Reset count"');
    expect(html).toContain('disabled=""');
    expect(html).toContain('<live-timer data-oe-activate="only"></live-timer>');
    expect(html).not.toContain('hydrate=');
    expect(html).not.toContain(' data-oe-activate="only" data-oe-props');
    expect(html).toContain('Edit <code class="font-mono text-brand">app/routes/index.tsx</code>');
    expect(html).toContain('to change this heading.');
    expect(html).toContain('<main id="content"');
    expect(html).toContain('class="page-content"');
    expect(html).toContain('aria-label="Island examples"');
    expect(html).toContain('Skip to content');
    expect(html).not.toContain('&lt;div class=&quot;page-content&quot;');
    expect(html).not.toContain('hydrate="visible"');
  });

  test('static SSR does not emit stray hydration spaces around empty text expressions', async () => {
    const source = `export default function Space({ value }: { value?: string }) {
  return <p>{value}</p>;
}`;
    const html = await renderComponentSsr(source, 'app/components/space.tsx', {}, {});
    expect(html).toBe('<p></p>');
  });

  test('enumerated boolean attributes and hidden strings preserve string values across SSR and client templates', async () => {
    const source = `import { signal } from '@openelement/element';
export default function Field() {
  const value = signal('');
  return (
    <div data-value={value.value}>
      <input
        type="text"
        spellcheck={false}
        draggable={false}
        contenteditable={false}
        hidden="until-found"
        onInput={(event) => { value.value = (event.target as HTMLInputElement).value; }}
      />
    </div>
  );
    }`;
    const compiled = compileComponent(source, { filePath: 'app/components/field.tsx' });
    const templateText = compiled.clientCode.replaceAll('\\"', '"').replaceAll("\\'", "'");
    expect(templateText).toContain('spellcheck="false"');
    expect(templateText).toContain('draggable="false"');
    expect(templateText).toContain('contenteditable="false"');
    expect(templateText).toMatch(/hidden=(?:"until-found"|until-found)/);
    const html = await renderComponentSsr(
      source,
      'app/components/field.tsx',
      {},
      {},
      { activate: 'load' },
    );
    expect(html).toContain('spellcheck="false"');
    expect(html).toContain('draggable="false"');
    expect(html).toContain('contenteditable="false"');
    expect(html).toContain('hidden="until-found"');
  });

  test('call-site hydrate and media are reserved and never leaked into props', async () => {
    const myCounterSource = readTemplate('components/my-counter.tsx.tmpl');
    const myCounter = compileComponent(myCounterSource, {
      filePath: 'app/components/my-counter.tsx',
    });
    const pageSource = `import MyCounter from '../components/my-counter';
export default function Page() {
  return <main><MyCounter start={5} hydrate="visible" media="(min-width: 600px)" /></main>;
}`;
    const page = compileServerModule(pageSource, {
      filePath: 'app/routes/page.tsx',
      resolveImport(specifier) {
        return specifier === '../components/my-counter'
          ? {
              kind: 'live',
              tag: 'my-counter',
              moduleId: './my-counter.ssr.mjs',
              ssrExport: 'MyCounter__ssr',
            }
          : null;
      },
    });
    expect(page.code).toContain('activate: "visible"');
    expect(page.code).toContain('media: "(min-width: 600px)"');
    expect(page.code).not.toContain('"hydrate"');
    const calls: unknown[][] = [];
    const tracker = (globalThis as unknown as { __oeTrackIsland?: (...args: unknown[]) => void })
      .__oeTrackIsland;
    (globalThis as unknown as { __oeTrackIsland?: (...args: unknown[]) => void }).__oeTrackIsland =
      (...args: unknown[]) => {
        calls.push(args);
      };
    try {
      const module = await importCompiledModules(
        {
          'my-counter.ssr.mjs': stripCssImports(myCounter.ssrCode),
          'page.ssr.mjs': stripCssImports(page.code),
        },
        'page.ssr.mjs',
      );
      const html = String((module.default as () => unknown)());
      expect(html).toContain('data-oe-activate="visible"');
      expect(html).toContain('data-oe-media="(min-width: 600px)"');
      const seedMatch = /data-oe-props="([^"]*)"/.exec(html);
      expect(seedMatch).not.toBeNull();
      const seedRaw = seedMatch![1]!
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&amp;/g, '&');
      const seed = JSON.parse(seedRaw) as Record<string, unknown>;
      expect(seed).toEqual({ start: 5 });
      expect(seed).not.toHaveProperty('hydrate');
      expect(seed).not.toHaveProperty('media');
      expect(calls).toEqual([
        ['my-counter', './my-counter.ssr.mjs', 'visible', '(min-width: 600px)'],
      ]);
    } finally {
      if (tracker === undefined) {
        delete (globalThis as unknown as { __oeTrackIsland?: unknown }).__oeTrackIsland;
      } else {
        (globalThis as unknown as { __oeTrackIsland?: unknown }).__oeTrackIsland = tracker;
      }
    }
  });

  test('invalid or dynamic hydrate strategies fail closed with OEC9054', () => {
    const counterSource = readTemplate('components/my-counter.tsx.tmpl');
    const counter = compileComponent(counterSource, {
      filePath: 'app/components/my-counter.tsx',
    });
    const invalidPage = `import MyCounter from '../components/my-counter';
export default function Page() {
  return <MyCounter hydrate="eager" />;
}`;
    const error = expectOpenElementError(
      () =>
        compileServerModule(invalidPage, {
          filePath: 'app/routes/page.tsx',
          resolveImport: () => ({
            kind: 'live',
            tag: 'my-counter',
            moduleId: './my-counter.ssr.mjs',
            ssrExport: 'MyCounter__ssr',
          }),
        }),
      'OEC9054',
    );
    expect(error.diagnostics?.[0]?.code).toBe('OEC9054');
    expect(error.loc?.line).toBe(3);
    expect(error.reason).toContain('load');
    expect(error.fix).toContain('hydrate="load"');
    expect(counter.liveness).toBe('live');

    const dynamicPage = `import MyCounter from '../components/my-counter';
export default function Page({ strategy }: { strategy: string }) {
  return <MyCounter hydrate={strategy} />;
}`;
    expectOpenElementError(
      () =>
        compileServerModule(dynamicPage, {
          filePath: 'app/routes/page.tsx',
          resolveImport: () => ({
            kind: 'live',
            tag: 'my-counter',
            moduleId: './my-counter.ssr.mjs',
            ssrExport: 'MyCounter__ssr',
          }),
        }),
      'OEC9054',
    );
  });

  test('hydrate="only" skips component SSR and emits the host placeholder plus tracker', async () => {
    const timerSource = readTemplate('components/live-timer.tsx.tmpl');
    const timer = compileComponent(timerSource, {
      filePath: 'app/components/live-timer.tsx',
    });
    const pageSource = `import LiveTimer from '../components/live-timer';
export default function Page() {
  return <LiveTimer hydrate="only" />;
}`;
    const page = compileServerModule(pageSource, {
      filePath: 'app/routes/page.tsx',
      resolveImport: () => ({
        kind: 'live',
        tag: 'live-timer',
        moduleId: './live-timer.ssr.mjs',
        ssrExport: 'LiveTimer__ssr',
      }),
    });
    const calls: unknown[][] = [];
    const original = (globalThis as unknown as { __oeTrackIsland?: unknown }).__oeTrackIsland;
    (globalThis as unknown as { __oeTrackIsland?: (args: unknown[]) => void }).__oeTrackIsland = (
      ...args: unknown[]
    ) => {
      calls.push(args);
    };
    try {
      const module = await importCompiledModules(
        {
          'live-timer.ssr.mjs': stripCssImports(timer.ssrCode),
          'page.ssr.mjs': stripCssImports(page.code),
        },
        'page.ssr.mjs',
      );
      const html = String((module.default as () => unknown)());
      expect(html).toBe('<live-timer data-oe-activate="only"></live-timer>');
      expect(html).not.toContain('data-oe-ssr');
      expect(calls).toEqual([['live-timer', './live-timer.ssr.mjs', 'only']]);
    } finally {
      if (original === undefined) {
        delete (globalThis as unknown as { __oeTrackIsland?: unknown }).__oeTrackIsland;
      } else {
        (globalThis as unknown as { __oeTrackIsland?: unknown }).__oeTrackIsland = original;
      }
    }
  });

  test('static and local components compose directly with trusted children', async () => {
    const shellSource = readTemplate('components/site-shell.tsx.tmpl');
    const shell = compileComponent(shellSource, { filePath: 'app/components/site-shell.tsx' });
    const pageSource = `import SiteShell from '../components/site-shell';
function InfoCard({ title, children }: { title: string; children?: unknown }) {
  return <section class="info"><h2>{title}</h2>{children}</section>;
}
export default function Page() {
  return (
    <SiteShell currentPath="/about">
      <InfoCard title="About"><p>Local child</p></InfoCard>
    </SiteShell>
  );
}`;
    const page = compileServerModule(pageSource, {
      filePath: 'app/routes/about.tsx',
      resolveImport: (specifier) =>
        specifier === '../components/site-shell'
          ? { kind: 'static', moduleId: './site-shell.ssr.mjs', ssrExport: 'SiteShell' }
          : null,
    });
    expect(page.code).toContain('SiteShell({');
    expect(page.code).toContain('trustedHtml(');
    expect(page.code).toContain('InfoCard({');
    const module = await importCompiledModules(
      {
        'site-shell.ssr.mjs': stripCssImports(shell.ssrCode),
        'about.ssr.mjs': stripCssImports(page.code),
      },
      'about.ssr.mjs',
    );
    const html = String((module.default as () => unknown)());
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('<section class="info"><h2>About</h2><p>Local child</p></section>');
    expect(html).not.toContain('&lt;section');
    expect(html).not.toContain('&lt;main');
  });
});

describe('shadow DSD SSR output', () => {
  test('renders open and closed templates with marked style links', async () => {
    const source = `import { signal } from '@openelement/element';
export default function ShadowCard({ title = 'Card' }: { title?: string }) {
  const count = signal(1);
  return (
    <template shadowrootmode="open" shadowrootdelegatesfocus>
      <button type="button" onClick={() => count.value++}>{title}: {count.value}</button>
      <slot name="icon"></slot>
    </template>
  );
}`;
    const html = await renderComponentSsr(
      source,
      'app/components/shadow-card.tsx',
      { styles: ['/shadow-card.css'] },
      {},
      { activate: 'load' },
    );
    expect(html).toContain('<template shadowrootmode="open" shadowrootdelegatesfocus="">');
    expect(html).toContain('<link rel="stylesheet" href="/shadow-card.css" data-oe-static-styles>');
    expect(html).toContain('<button type="button">Card<!---->: <!---->1</button>');
    expect(html).toContain('<slot name="icon"></slot>');
    expect(html).toContain('</template></shadow-card>');

    const closed = await renderComponentSsr(
      source.replace('shadowrootmode="open"', 'shadowrootmode="closed"'),
      'app/components/shadow-card.tsx',
      { styles: ['/shadow-card.css'] },
      {},
      { activate: 'idle' },
    );
    expect(closed).toContain('<template shadowrootmode="closed"');
    expect(closed).toContain('data-oe-activate="idle"');
  });
});

describe('conditionals and nested keyed lists', () => {
  test('emit exact hydration markers and rewrite nested item references', async () => {
    const source = `import { signal } from '@openelement/element';
interface Group { id: string; title: string; rows: readonly { id: string; label: string }[] }
export default function Matrix({ groups }: { groups: readonly Group[] }) {
  const show = signal(true);
  return (
    <section>
      <button type="button" onClick={() => { show.value = !show.value; }}>toggle</button>
      {show.value ? (
        <div class="groups">
          {groups.map((group, groupIndex) => (
            <article key={group.id} data-group={group.id}>
              <h3>{group.title}:{groupIndex}</h3>
              <ul>
                {group.rows.map((row, rowIndex) => (
                  <li key={row.id} data-row={row.id}>{row.label}:{rowIndex}</li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      ) : (
        <p class="empty">none</p>
      )}
    </section>
  );
}`;
    const compiled = compileComponent(source, { filePath: 'app/components/matrix.tsx' });
    expect(compiled.liveness).toBe('live');
    expect(compiled.ssrCode).toContain('<!--oe:b:start-->');
    expect(compiled.ssrCode).toContain('<!--oe:b:end-->');
    expect(compiled.ssrCode).toContain('<!--oe:l:start-->');
    expect(compiled.ssrCode).toContain('<!--oe:l:end-->');
    expect(compiled.clientCode).toContain('blk(');
    expect(compiled.clientCode).toContain('each(');
    expect(compiled.clientCode).toContain('__item');
    expect(compiled.clientCode).toContain('__item1');
    expect(compiled.clientCode).toContain('__idx1');

    const groups = [
      { id: 'g1', title: 'One', rows: [{ id: 'a', label: 'Alpha' }] },
      {
        id: 'g2',
        title: 'Two',
        rows: [
          { id: 'b', label: 'Beta' },
          { id: 'c', label: 'Gamma' },
        ],
      },
    ];
    const html = await renderComponentSsr(
      source,
      'app/components/matrix.tsx',
      {},
      { groups },
      { activate: 'load' },
    );
    expect(html).toContain('<!--oe:b:start-->');
    expect(html).toContain('<!--oe:b:end-->');
    expect(html).toContain('<!--oe:l:start-->');
    expect(html).toContain('<!--oe:l:end-->');
    expect((html.match(/<!--oe:l:start-->/g) ?? []).length).toBe(3);
    expect(html).toContain('data-group="g1"');
    expect(html).toContain('One<!---->:<!---->0');
    expect(html).toContain('data-row="a"');
    expect(html).toContain('Alpha<!---->:<!---->0');
    expect(html).toContain('Two<!---->:<!---->1');
    expect(html).toContain('Beta<!---->:<!---->0');
    expect(html).toContain('Gamma<!---->:<!---->1');
    expect(html).toContain('data-oe-ssr=""');
  });
});

describe('SSR security matrix', () => {
  test('refuses static javascript/data URL sinks at compile time', () => {
    const staticLink = `export default function Bad() {
  return <a href="javascript:alert(1)">bad</a>;
}`;
    expectOpenElementError(
      () => compileComponent(staticLink, { filePath: 'app/components/bad.tsx' }),
      'OE_UNSAFE_URL_SINK',
    );
    const staticSrc = `export default function Bad() {
  return <img src={'java\\tscript:alert(1)'} alt="x" />;
}`;
    expectOpenElementError(
      () => compileServerModule(staticSrc, { filePath: 'app/components/bad.tsx' }),
      'OE_UNSAFE_URL_SINK',
    );
  });

  test('escapes dynamic text and refuses dynamic URL sinks at SSR runtime', async () => {
    const textSource = `export default function Text({ user }: { user: string }) {
  return <p>{user}</p>;
}`;
    const html = await renderComponentSsr(
      textSource,
      'app/components/text.tsx',
      {},
      {
        user: '<script>alert("x")</script>',
      },
    );
    expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
    expect(html).not.toContain('<script>alert');

    const urlSource = `export default function Link({ url }: { url: string }) {
  return <a href={url}>link</a>;
}`;
    await expect(
      renderComponentSsr(
        urlSource,
        'app/components/link.tsx',
        {},
        {
          url: 'javascript:alert(1)',
        },
      ),
    ).rejects.toMatchObject({ code: 'OE_UNSAFE_URL_SINK' });
  });

  test('rejects prototype-polluting prop keys at compile time', () => {
    const attrSource = `export default function Bad({ value }: { value: string }) {
  return <div __proto__={value}>x</div>;
}`;
    const error = expectOpenElementError(
      () => compileComponent(attrSource, { filePath: 'app/components/bad.tsx' }),
      'OEC9011',
    );
    expect(error.loc?.line).toBe(2);

    const objectSource = `export default function Bad({ value }: { value: string }) {
  return <div style={{ constructor: value }}>x</div>;
}`;
    expectOpenElementError(
      () => compileComponent(objectSource, { filePath: 'app/components/bad.tsx' }),
      'OEC9011',
    );

    const propSource = `export default function Bad({ value }: { value: string }) {
  return <div prototype={value}>x</div>;
}`;
    expectOpenElementError(
      () => compileServerModule(propSource, { filePath: 'app/components/bad.tsx' }),
      'OEC9011',
    );
  });

  test('serializes boolean aria attributes and Branded trustedHtml safely', async () => {
    const booleanSource = `export default function Toggle({ pressed }: { pressed: boolean }) {
  return <button type="button" aria-pressed={pressed} disabled={pressed}>go</button>;
}`;
    const enabled = await renderComponentSsr(
      booleanSource,
      'app/components/toggle.tsx',
      {},
      { pressed: false },
    );
    expect(enabled).toContain('aria-pressed="false"');
    expect(enabled).not.toContain('disabled=""');
    const disabled = await renderComponentSsr(
      booleanSource,
      'app/components/toggle.tsx',
      {},
      { pressed: true },
    );
    expect(disabled).toContain('aria-pressed="true"');
    expect(disabled).toContain('disabled=""');

    const richSource = `import { trustedHtml } from '@openelement/element';
export default function Rich({ raw, user }: { raw: string; user: string }) {
  return <div><span class="raw">{trustedHtml(raw)}</span><span class="user">{user}</span></div>;
}`;
    const html = await renderComponentSsr(
      richSource,
      'app/components/rich.tsx',
      {},
      {
        raw: '<b>trusted</b>',
        user: '<b>untrusted</b>',
      },
    );
    expect(html).toContain('<span class="raw"><b>trusted</b></span>');
    expect(html).toContain('<span class="user">&lt;b&gt;untrusted&lt;/b&gt;</span>');
  });

  test('SSR stubs keep reactive primitives, forms and context safe', async () => {
    const source = `import { createContext, effect, onConnect, provideContext, ref, signal, useContext, useFormInternals } from '@openelement/element';
const Theme = createContext('theme', 'light');
export default function Probe({ start = 2 }: { start?: number }) {
  const count = signal(start);
  const handle = ref<HTMLButtonElement>();
  const internals = useFormInternals();
  provideContext(Theme, 'provided');
  const theme = useContext(Theme);
  effect(() => {
    onConnect(() => {
      document.title = String(count.value);
    });
    count.value = start + 1;
  });
  internals.setFormValue(String(count.value));
  return <output data-ref={String(handle.current)}>{theme.value}:{count.value}:{String(internals.checkValidity())}</output>;
}`;
    const compiled = compileComponent(source, { filePath: 'app/components/probe.tsx' });
    expect(compiled.formAssociated).toBe(true);
    expect(compiled.ssrCode).toContain('__ssrSignal');
    expect(compiled.ssrCode).toContain('__ssrFormInternals');
    expect(compiled.ssrCode).not.toContain("from '@openelement/element'");
    const html = await renderComponentSsr(source, 'app/components/probe.tsx', {}, { start: 4 });
    expect(html).toContain(
      '<output data-ref="null">provided<!---->:<!---->4<!---->:<!---->true</output>',
    );
  });

  test('starter live timer SSR producer is safe despite DOM reads inside effects', async () => {
    const timerSource = readTemplate('components/live-timer.tsx.tmpl');
    const html = await renderComponentSsr(
      timerSource,
      'app/components/live-timer.tsx',
      {},
      {},
      {
        activate: 'load',
      },
    );
    expect(html).toContain('data-oe-activate="load"');
    expect(html).toContain('0.0');
    expect(html).toContain('Pause');
  });
});
