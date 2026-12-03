import ts from 'typescript';
import { expect, test } from 'vitest';
import { __h, __t } from '../../element/src/server.ts';
import { compileServerComponentModule } from '../src/internal/compiler/semantic-core/server-component.ts';

const FILE = '/app/routes/value-guard.tsx';

const source = `
export function Page(props: {
  early: boolean;
  text: boolean;
  read: () => { title: string; body: { message: string }; url: string };
}) {
  if (props.early) return <p>early</p>;
  const model = props.read();
  const title = model.title;
  if (props.text) return 'prefix-' + title;
  return <a title={title} href={model.url}>{model.body.message}</a>;
}
`;

const textReturns = ["'prefix-' + title", '`prefix-${title}`'];

test.each(textReturns)('server escapes a guarded text return written as %s', (expression) => {
  const authored = source.replace("'prefix-' + title", expression);
  const artifact = compileServerComponentModule(authored, FILE)!;
  expect(artifact.code).not.toContain('customElements');
  const js = ts.transpileModule(artifact.code, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports: Record<string, (props: unknown) => string> = {};
  Function(
    'exports',
    'require',
    js,
  )(exports, (specifier: string) => {
    expect(specifier).toBe('@openelement/element/server');
    return { __h, __t };
  });
  const page = exports.Page!;
  const reads: string[] = [];
  let url = '/safe?x=1&y=2';
  const read = () => {
    reads.push('read');
    return {
      get title() {
        reads.push('title');
        return '<title>';
      },
      get body() {
        reads.push('body');
        return { message: '<message>' };
      },
      get url() {
        reads.push('url');
        return url;
      },
    };
  };

  expect(page({ early: true, text: false, read })).toBe('<p>early</p>');
  expect(reads.splice(0)).toEqual([]);
  expect(page({ early: false, text: true, read })).toBe('prefix-&lt;title&gt;');
  expect(reads.splice(0)).toEqual(['read', 'title']);
  expect(page({ early: false, text: false, read })).toBe(
    '<a title="&lt;title&gt;" href="/safe?x=1&amp;y=2">&lt;message&gt;</a>',
  );
  expect(reads.splice(0)).toEqual(['read', 'title', 'url', 'body']);
  url = 'javascript:alert(1)';
  expect(() => page({ early: false, text: false, read })).toThrow();
});
