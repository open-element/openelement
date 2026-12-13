import { expect, test } from 'vitest';
import { OpenElementError } from '@openelement/element';
import { serializeHeadExtras } from '../src/vite/head-injection.ts';
import {
  buildCriticalHeadExtras,
  minifyCriticalCss,
} from '../src/vite/internal/ssg/critical-assets.ts';

function serialize(fragment: string, transformCss = minifyCriticalCss) {
  return serializeHeadExtras({ headFragments: [fragment] }, transformCss);
}

test('validated styles preserve attributes, precede links and scripts, and keep the RAWTEXT boundary', () => {
  const fragment = '<meta content="İ"><STYLE nonce="a>  b">p { color: red }</StYlE\t >';
  expect(
    serializeHeadExtras(
      {
        headFragments: [fragment],
        stylesheets: ['/app.css'],
        scripts: [{ src: '/app.js', defer: true, integrity: 'sha384-id' }],
      },
      minifyCriticalCss,
    ),
  ).toBe(
    [
      '<meta content="İ"><STYLE nonce="a>  b">p{color:red}</StYlE\t >',
      '<link rel="stylesheet" href="/app.css" />',
      '<script defer src="/app.js" integrity="sha384-id" crossorigin="anonymous"></script>',
    ].join('\n  '),
  );
  expect(serialize(fragment, () => 'p::after{content:"</stylesheet>"}')).toContain('</stylesheet>');
  expect(() => serialize(fragment, () => 'p::after{content:"</style>"}')).toThrow(
    'early </style> end tag',
  );
});

test.each([
  '<script src="/x.js"></script>',
  '<style onclick="evil()">p{color:red}</style>',
  '<style>p{color:red}</style/></style>',
  '<style>p{color:red}</style\u00a0>',
  '<meta content="İ"><STYLE>@import "x";</STYLE>',
  String.raw`<style>@\69mport url(https://evil.example/x.css)</style>`,
  String.raw`<style>body{background:u\72l(javascript:alert(1))}</style>`,
])('refuses unsafe head fragments %s', (fragment) => {
  expect(() => serialize(fragment)).toThrow(OpenElementError);
});

test('critical assets reject blocking cross-origin head scripts', () => {
  const src = 'https://cdn.example.org/app.js';
  expect(() => buildCriticalHeadExtras({ criticalAssets: {} }, [{ src }])).toThrow(
    'cross-origin synchronous script',
  );
  expect(() =>
    buildCriticalHeadExtras({ criticalAssets: {} }, [{ src, defer: true }]),
  ).not.toThrow();
});

test('CSS guard parity: style tags and critical inline CSS reach the same verdict', () => {
  const headVerdict = (css: string): { verdict: string; code?: string; message?: string } => {
    try {
      serialize(`<style>${css}</style>`);
      return { verdict: 'PASS' };
    } catch (e) {
      return {
        verdict: 'THROW',
        code: (e as OpenElementError).code,
        message: (e as Error).message,
      };
    }
  };
  const criticalVerdict = (css: string): { verdict: string; code?: string; message?: string } => {
    try {
      buildCriticalHeadExtras({ criticalAssets: { styles: [{ css }] } });
      return { verdict: 'PASS' };
    } catch (e) {
      return {
        verdict: 'THROW',
        code: (e as OpenElementError).code,
        message: (e as Error).message,
      };
    }
  };
  const rejections: Array<[string, string]> = [
    ['@import url(https://evil.example/x.css);', 'Unsafe CSS'],
    ['.a::after{content:"/* @import url(evil); */"}', 'Unsafe CSS'],
    ['@im/**/port url(https://evil.example/x.css);', 'Unsafe CSS'],
    ['.a { color: red; } /* unterminated', 'unterminated CSS comment'],
  ];
  for (const [css, message] of rejections) {
    const head = headVerdict(css);
    const critical = criticalVerdict(css);
    expect(head.verdict, `head path must reject: ${css}`).toEqual('THROW');
    expect(critical.verdict, `critical path must reject: ${css}`).toEqual('THROW');
    expect(head.message!).toContain(message);
    expect(critical.message!).toContain(message);
    // Error codes stay per-path: the head guard only knows
    // UNSAFE_HEAD_INJECTION; unterminated comments on the critical path keep
    // INVALID_CRITICAL_ASSETS.
    expect(head.code).toEqual('UNSAFE_HEAD_INJECTION');
    if (message === 'Unsafe CSS') expect(critical.code).toEqual('UNSAFE_HEAD_INJECTION');
    else expect(critical.code).toEqual('INVALID_CRITICAL_ASSETS');
  }
  const benign = '.icon::before{content:"/*keep*/";color:red}';
  expect(headVerdict(benign).verdict).toEqual('PASS');
  expect(criticalVerdict(benign).verdict).toEqual('PASS');
});

test('head scripts preserve SRI and explicit CORS, and validate the normalized URL', () => {
  const render = (src: string) =>
    serializeHeadExtras(
      {
        headFragments: [],
        scripts: [{ src, defer: true, integrity: 'sha384-id', crossorigin: 'use-credentials' }],
      },
      minifyCriticalCss,
    );
  expect(render('https://cdn.example.com/a\tpp\n.js')).toBe(
    '<script defer src="https://cdn.example.com/app.js" integrity="sha384-id" crossorigin="use-credentials"></script>',
  );
  expect(() => render('java\tscript:alert(1)')).toThrow('Unsafe URL');
});

test.each(['', ' \t\r\n '])('rejects empty script and stylesheet URLs %j', (url) => {
  for (const entries of [{ scripts: [{ src: url }] }, { stylesheets: [url] }]) {
    expect(() => serializeHeadExtras({ headFragments: [], ...entries }, minifyCriticalCss)).toThrow(
      'non-empty URL',
    );
  }
});

test('only the explicit external policy permits a blocking cross-origin stylesheet', () => {
  const href = 'https://cdn.example.org/site.css';
  const styles = [{ href, renderBlocking: false }];
  expect(() => buildCriticalHeadExtras({ criticalAssets: { styles } })).toThrow(
    'allowExternalRenderBlocking:true',
  );
  const allowed = buildCriticalHeadExtras({
    criticalAssets: { styles: [{ href }], allowExternalRenderBlocking: true },
  });
  expect(allowed.headExtras).toContain(`<link rel="stylesheet" href="${href}" />`);
});
