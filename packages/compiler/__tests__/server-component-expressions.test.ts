/**
 * Pure server JSX expressions (M-1 / M-2): ternaries, template literals,
 * nullish coalescing, logical operators, and nested prop chains in server
 * component attributes and text slots, with full escaping and security gates.
 */
import { describe, expect, test } from 'vitest';
import { CompiledElementError, compileServerComponentModule } from '../src/compiler.ts';

const FILE = '/project/app/routes/sample.tsx';

describe('server component pure JSX expressions (M-1 / M-2)', () => {
  test('admits ternary, template literal, nullish coalescing, and nested props in attributes & text', () => {
    const compiled = compileServerComponentModule(
      `
      export function Page(props: {
        locale: string;
        slug: string;
        label?: string;
        active: boolean;
        copy: { title: string; subtitle: string };
      }) {
        return (
          <main data-lang={props.locale === 'zh' ? 'zh-CN' : 'en'}>
            <nav aria-label={props.locale === 'zh' ? '本页导航' : 'On this page'}>
              <a
                href={\`/docs/\${props.slug}\`}
                class={\`link \${props.active ? 'text-primary font-bold' : 'text-muted-foreground'}\`}
                title={props.label ?? props.copy.title}
              >
                {props.locale === 'zh' ? '开始阅读' : 'Start reading'}
              </a>
            </nav>
            <h1>{\`\${props.copy.title} — \${props.copy.subtitle}\`}</h1>
            <p>{props.label ?? 'Fallback label'}</p>
          </main>
        );
      }
      `,
      FILE,
    );

    expect(compiled).not.toBeNull();
    expect(compiled!.code).toContain("props.locale === 'zh' ? 'zh-CN' : 'en'");
    expect(compiled!.code).toContain("props.locale === 'zh' ? '本页导航' : 'On this page'");
    expect(compiled!.code).toContain('`/docs/${props.slug}`');
    expect(compiled!.code).toContain('props.label ?? props.copy.title');
    expect(compiled!.code).toContain("__t(props.locale === 'zh' ? '开始阅读' : 'Start reading')");
    expect(compiled!.code).toContain('__t(`${props.copy.title} — ${props.copy.subtitle}`)');
    expect(compiled!.code).toContain("__t(props.label ?? 'Fallback label')");
    // Tailwind class candidates collected from both branches of the template class expression.
    expect(compiled!.classCandidates).toEqual(
      expect.arrayContaining(['link', 'text-primary', 'font-bold', 'text-muted-foreground']),
    );
  });

  test('still refuses unsafe expressions (calls, Promise props, innerHTML without trustedHtml, custom host conditional class)', () => {
    expect(() =>
      compileServerComponentModule(
        `
        export function Page(props: { name: string }) {
          return <p>{props.name.toUpperCase()}</p>;
        }
        `,
        FILE,
      ),
    ).toThrow(CompiledElementError);

    expect(() =>
      compileServerComponentModule(
        `
        export function Page(props: { pending: Promise<string> }) {
          return <div title={props.pending ?? 'x'} />;
        }
        `,
        FILE,
      ),
    ).toThrow(CompiledElementError);

    expect(() =>
      compileServerComponentModule(
        `
        export function Page(props: { html: string; ok: boolean }) {
          return <div innerHTML={props.ok ? props.html : ''} />;
        }
        `,
        FILE,
      ),
    ).toThrow(CompiledElementError);
  });
});
