/**
 * buildHeadExtras structured stylesheet/script/fragment rows and CSS-guard parity.
 *
 * Split from `head-injection.test.ts` (Alpha18 wave 3b): the tests are moved
 * verbatim (their names are unchanged); the route-fragment constant lives in
 * `head-injection-testlib.ts`.
 */

import { expect, test } from 'vitest';
import { assertThrowsIncludes } from '../../../tests/lib/vitest-asserts.ts';
import { OpenElementError } from '@openelement/element';
import { buildHeadExtras, serializeHeadExtras } from '../src/vite/head-injection.ts';
import { buildCriticalHeadExtras } from '../src/vite/internal/ssg/critical-assets.ts';
import { createOpenPluginState } from '../src/vite/plugin-config.ts';

test('plugin minifies only validated CSS bodies and preserves the input and head order', () => {
  const raw = '<style nonce="a>  b" title="two  words">a { color: red; }</style>';
  // JavaScript callers can pass the public helper directly to Array.map.
  expect([{ headExtras: raw }].map(buildHeadExtras)[0].headExtras).toBe(raw);
  const criticalAssets = { inlineScripts: ['ready()'] };
  const state = createOpenPluginState({
    criticalAssets,
    headExtras: raw,
    inject: { stylesheets: ['/ignored.css'] },
  });
  expect(state.rawHeadExtras).toBe(raw);
  expect(state.headExtrasValue).toBe(
    '<script>ready()</script>\n  <style nonce="a>  b" title="two  words">a{color:red;}</style>',
  );
  expect(state.allowHeadExtrasValue).toBe(true);
  const injected = createOpenPluginState({
    inject: { headFragments: [raw], stylesheets: ['/app.css'], scripts: ['/app.js'] },
  });
  expect(injected.headExtrasValue).toBe(
    '<style nonce="a>  b" title="two  words">a{color:red;}</style>\n  <link rel="stylesheet" href="/app.css" />\n  <script type="module" src="/app.js"></script>',
  );
});

test('inline CSS compacts structure without merging descendant selectors or calc tokens', () => {
  const css = '.card [data-price] { width: calc(100% + 2px); } .card :hover { color: red; }';
  const raw = `<style>${css}</style>`;
  const compact =
    '<style>.card [data-price]{width:calc(100% + 2px);}.card :hover{color:red;}</style>';
  for (const options of [
    { headExtras: raw },
    { inject: { headFragments: [raw] } },
    { criticalAssets: { styles: [{ css }] } },
  ])
    expect(createOpenPluginState(options).headExtrasValue).toBe(compact);
  expect(
    createOpenPluginState({ criticalAssets: { styles: [{ css }], minifyInlineStyles: false } })
      .headExtrasValue,
  ).toBe(raw);
});

test('case folding cannot shift a style boundary after Unicode text', () => {
  expect(() =>
    createOpenPluginState({ headExtras: '<meta content="İ"><STYLE>p { color: red }</STYLE>' }),
  ).not.toThrow();
  expect(() =>
    createOpenPluginState({ headExtras: '<meta content="İ"><STYLE>@import "x";</STYLE>' }),
  ).toThrow('Unsafe CSS');
});

test('head serialization verifies the RAWTEXT boundary after CSS transformation', () => {
  const fragment = '<STYLE>p { color: red; }</StYlE\t >';
  expect(createOpenPluginState({ headExtras: fragment }).headExtrasValue).toBe(
    '<STYLE>p{color:red;}</StYlE\t >',
  );
  const serialize = (css: string) => serializeHeadExtras({ headExtras: fragment }, () => css);
  const transformed = 'p::after{content:"</stylesheet>"}';
  expect(serialize(transformed).headExtras).toBe(`<STYLE>${transformed}</StYlE\t >`);
  const error = assertThrowsIncludes(
    () => serialize('p::after{content:"</style>"}'),
    OpenElementError,
    'early </style> end tag',
  );
  expect(error.code).toBe('UNSAFE_HEAD_INJECTION');
});

test.each(['</style/></style>', '</style\u00a0>'])(
  'configured head styles reject invalid closing syntax %s',
  (endTags) => {
    const fragment = `<style>p { color: black; }${endTags}`;
    assertThrowsIncludes(() => buildHeadExtras({ headExtras: fragment }), OpenElementError);
    assertThrowsIncludes(
      () => createOpenPluginState({ inject: { headFragments: [fragment] } }),
      OpenElementError,
    );
  },
);

test('extra script attributes cannot change the URL or undo the loading policy', () => {
  for (const key of ['src', 'SRC', 'sRc']) {
    expect(() =>
      createOpenPluginState({
        criticalAssets: {},
        inject: {
          scripts: [{ src: '/local.js', attrs: { [key]: 'https://cdn.example.org/other.js' } }],
        },
      }),
    ).toThrow('inject.scripts.attrs');
  }
  for (const key of ['async', 'defer']) {
    expect(() =>
      createOpenPluginState({
        criticalAssets: {},
        inject: {
          scripts: [
            { src: 'https://cdn.example.org/app.js', [key]: true, attrs: { [key]: false } },
          ],
        },
      }),
    ).toThrow('inject.scripts.attrs');
  }
  const src = 'https://cdn.example.org/allowed.js';
  const state = createOpenPluginState({
    criticalAssets: {},
    inject: { scripts: [{ src, defer: true, attrs: { SRC: src, DEFER: '', nonce: 'signed' } }] },
  });
  expect(state.headExtrasValue).toBe(`<script defer src="${src}" nonce="signed"></script>`);
});

test.each(['scripts', 'stylesheets'] as const)(
  'inject.%s keeps one integrity and CORS policy across mixed-case attributes',
  (channel) => {
    const render = (
      attrs: Record<string, string | boolean>,
      crossorigin?: 'anonymous' | 'use-credentials',
    ) => {
      const asset = { integrity: 'sha384-expected', crossorigin, attrs };
      const inject =
        channel === 'scripts'
          ? { scripts: [{ src: '/app.js', ...asset }] }
          : { stylesheets: [{ href: '/app.css', ...asset }] };
      return createOpenPluginState({ inject }).headExtrasValue!;
    };
    const conflicts: Record<string, string>[] = [
      { INTEGRITY: 'sha384-different' },
      { crossOrigin: 'use-credentials' },
    ];
    for (const attrs of conflicts) {
      expect(() => render(attrs)).toThrow(`inject.${channel}.attrs`);
    }
    expect(() => render({ CROSSORIGIN: 'anonymous' }, 'use-credentials')).toThrow(
      `inject.${channel}.attrs`,
    );
    const html = render({
      Integrity: 'sha384-expected',
      crossOrigin: 'ANONYMOUS',
      nonce: 'signed',
    });
    expect(html.match(/\bintegrity=/gi)).toHaveLength(1);
    expect(html.match(/\bcrossorigin=/gi)).toHaveLength(1);
    expect(html).toContain('nonce="signed"');
    expect(html).toContain('crossorigin="anonymous"');
    expect(render({ integrity: false, crossOrigin: false })).toContain(
      'integrity="sha384-expected" crossorigin="anonymous"',
    );
    if (channel === 'stylesheets') {
      expect(() => render({ HREF: '/other.css' })).toThrow('inject.stylesheets.attrs');
      expect(render({ REL: 'STYLESHEET' }).match(/\brel=/gi)).toHaveLength(1);
    }
    expect(render({ crossorigin: 'use-credentials' }, 'use-credentials')).toContain(
      'crossorigin="use-credentials"',
    );
  },
);

test('buildHeadExtras: returns undefined when no inject config', () => {
  const result = buildHeadExtras({});
  expect(result.headExtras).toEqual(undefined);
  expect(result.allowHeadExtrasScripts).toEqual(false);
});

test('buildHeadExtras: empty inject produces undefined', () => {
  const result = buildHeadExtras({ inject: {} });
  expect(result.headExtras).toEqual('');
  expect(result.allowHeadExtrasScripts).toEqual(true);
});

test('buildHeadExtras: stylesheets generate link tags', () => {
  const result = buildHeadExtras({
    inject: {
      stylesheets: ['https://cdn.example.com/app.css'],
    },
  });
  expect(result.headExtras!).toContain('<link rel="stylesheet"');
  expect(result.headExtras!).toContain('href="https://cdn.example.com/app.css"');
  expect(result.allowHeadExtrasScripts).toEqual(true);
});

test('buildHeadExtras: multiple stylesheets in order', () => {
  const result = buildHeadExtras({
    inject: {
      stylesheets: ['https://cdn.example.com/base.css', 'https://cdn.example.com/theme.css'],
    },
  });
  const lines = result.headExtras!.split('\n');
  expect(lines[0]).toContain('base.css');
  expect(lines[1]).toContain('theme.css');
});

test('buildHeadExtras: stylesheets with integrity and crossorigin', () => {
  const result = buildHeadExtras({
    inject: {
      stylesheets: [
        {
          href: 'https://cdn.example.com/app.css',
          integrity: 'sha384-abc123',
          crossorigin: 'anonymous',
        },
      ],
    },
  });
  expect(result.headExtras!).toContain('integrity="sha384-abc123"');
  expect(result.headExtras!).toContain('crossorigin="anonymous"');
});

test('buildHeadExtras: stylesheets with integrity auto-adds crossorigin', () => {
  const result = buildHeadExtras({
    inject: {
      stylesheets: [
        {
          href: 'https://cdn.example.com/app.css',
          integrity: 'sha384-abc123',
        },
      ],
    },
  });
  expect(result.headExtras!).toContain('integrity="sha384-abc123"');
  expect(result.headExtras!).toContain('crossorigin="anonymous"');
});

test('buildHeadExtras: stylesheets with custom attrs', () => {
  const result = buildHeadExtras({
    inject: {
      stylesheets: [
        {
          href: 'https://cdn.example.com/print.css',
          attrs: { media: 'print', 'data-theme': 'dark' },
        },
      ],
    },
  });
  expect(result.headExtras!).toContain('media="print"');
  expect(result.headExtras!).toContain('data-theme="dark"');
});

test('buildHeadExtras: rejects event handler attrs on structured stylesheet entries', () => {
  assertThrowsIncludes(
    () =>
      buildHeadExtras({
        inject: {
          stylesheets: [
            {
              href: 'https://cdn.example.com/print.css',
              attrs: { onload: 'alert(1)' },
            },
          ],
        },
      }),
    Error,
    'Unsafe attribute',
  );
});

test('buildHeadExtras: stylesheets with boolean attr', () => {
  const result = buildHeadExtras({
    inject: {
      stylesheets: [
        {
          href: 'https://cdn.example.com/app.css',
          attrs: { disabled: true },
        },
      ],
    },
  });
  expect(result.headExtras!).toContain('disabled');
  // Boolean attrs should not have ="true"
  expect(result.headExtras!.includes('disabled="true"')).toEqual(false);
});

test('buildHeadExtras: scripts generate script tags', () => {
  const result = buildHeadExtras({
    inject: {
      scripts: ['https://cdn.example.com/app.js'],
    },
  });
  expect(result.headExtras!).toContain('<script');
  expect(result.headExtras!).toContain('src="https://cdn.example.com/app.js"');
  expect(result.headExtras!).toContain('type="module"');
  expect(result.allowHeadExtrasScripts).toEqual(true);
});

test('buildHeadExtras: scripts with defer', () => {
  const result = buildHeadExtras({
    inject: {
      scripts: [{ src: 'https://cdn.example.com/app.js', defer: true }],
    },
  });
  expect(result.headExtras!).toContain('defer');
});

test('buildHeadExtras: scripts with async', () => {
  const result = buildHeadExtras({
    inject: {
      scripts: [{ src: 'https://cdn.example.com/app.js', async: true }],
    },
  });
  expect(result.headExtras!).toContain('async');
});

test('buildHeadExtras: scripts with integrity', () => {
  const result = buildHeadExtras({
    inject: {
      scripts: [
        {
          src: 'https://cdn.example.com/app.js',
          integrity: 'sha384-xyz789',
        },
      ],
    },
  });
  expect(result.headExtras!).toContain('integrity="sha384-xyz789"');
  expect(result.headExtras!).toContain('crossorigin="anonymous"');
});

test('buildHeadExtras: scripts with custom type', () => {
  const result = buildHeadExtras({
    inject: {
      scripts: [{ src: 'https://cdn.example.com/app.js', type: 'text/javascript' }],
    },
  });
  expect(result.headExtras!).toContain('type="text/javascript"');
});

test('buildHeadExtras: scripts with custom attrs', () => {
  const result = buildHeadExtras({
    inject: {
      scripts: [
        {
          src: 'https://cdn.example.com/worker.js',
          attrs: { 'data-worker': 'main' },
        },
      ],
    },
  });
  expect(result.headExtras!).toContain('data-worker="main"');
});

test('buildHeadExtras: rejects event handler attrs on structured script entries', () => {
  assertThrowsIncludes(
    () =>
      buildHeadExtras({
        inject: {
          scripts: [
            {
              src: 'https://cdn.example.com/worker.js',
              attrs: { onerror: 'alert(1)' },
            },
          ],
        },
      }),
    Error,
    'Unsafe attribute',
  );
});

test('buildHeadExtras: headFragments are included verbatim', () => {
  const result = buildHeadExtras({
    inject: {
      headFragments: ['<meta name="theme-color" content="#000">'],
    },
  });
  expect(result.headExtras).toEqual('<meta name="theme-color" content="#000">');
});

test('buildHeadExtras: headFragments reject script tags', () => {
  assertThrowsIncludes(
    () =>
      buildHeadExtras({
        inject: {
          headFragments: ['<script src="/x.js"></script>'],
        },
      }),
    Error,
    'inject.headFragments must not contain <script> tags',
  );
});

test('buildHeadExtras: passes trusted headFragments through verbatim', () => {
  const result = buildHeadExtras({
    inject: {
      headFragments: ['<meta name="x" content="ok">'],
    },
  });
  expect(result.headExtras).toEqual('<meta name="x" content="ok">');
});

test('buildHeadExtras: order is headFragments → stylesheets → scripts', () => {
  const result = buildHeadExtras({
    inject: {
      headFragments: ['<meta charset="utf-8">'],
      stylesheets: ['https://cdn.example.com/app.css'],
      scripts: ['https://cdn.example.com/app.js'],
    },
  });
  const lines = result
    .headExtras!.split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  expect(lines[0]).toContain('<meta');
  expect(lines[1]).toContain('<link');
  expect(lines[2]).toContain('<script');
});

test('buildHeadExtras: full inject with all three types', () => {
  const result = buildHeadExtras({
    inject: {
      headFragments: [
        '<meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width">',
      ],
      stylesheets: [
        'https://cdn.example.com/base.css',
        { href: 'https://cdn.example.com/theme.css', attrs: { media: 'screen' } },
      ],
      scripts: [{ src: 'https://cdn.example.com/app.js', defer: true }],
    },
  });
  expect(result.headExtras!).toContain('<meta charset="utf-8">');
  expect(result.headExtras!).toContain('<meta name="viewport"');
  expect(result.headExtras!).toContain('base.css');
  expect(result.headExtras!).toContain('theme.css');
  expect(result.headExtras!).toContain('app.js');
  expect(result.allowHeadExtrasScripts).toEqual(true);
});

test('buildHeadExtras: rejects unsafe URL in stylesheets', () => {
  assertThrowsIncludes(
    () =>
      buildHeadExtras({
        inject: {
          stylesheets: ['javascript:alert(1)'],
        },
      }),
    Error,
    'javascript: protocol is not allowed',
  );
});

test('buildHeadExtras: rejects unsafe URL in scripts', () => {
  assertThrowsIncludes(
    () =>
      buildHeadExtras({
        inject: {
          scripts: ['data:text/javascript,alert(1)'],
        },
      }),
    Error,
    'data: protocol is not allowed',
  );
});

test('buildHeadExtras: returns empty string for inject with no items', () => {
  const result = buildHeadExtras({
    inject: {
      headFragments: [],
      stylesheets: [],
      scripts: [],
    },
  });
  expect(result.headExtras).toEqual('');
});

test('buildHeadExtras: trusted headExtras are not rewritten (no implicit sanitizer)', () => {
  // http-equiv/base handling is the fragment author's responsibility: raw head
  // markup is trusted developer input, not an untrusted-HTML sanitization
  // boundary. A refresh redirect here can only come from the app's own config.
  const result = buildHeadExtras({
    headExtras: '<meta http-equiv="refresh" content="0;url=https://example.com/home">',
  });
  expect(result.headExtras).toEqual(
    '<meta http-equiv="refresh" content="0;url=https://example.com/home">',
  );
});

test('buildHeadExtras: trusted headExtras keep author-controlled base tags', () => {
  const result = buildHeadExtras({
    headExtras: '<base href="/docs/"><meta charset="utf-8">',
  });
  expect(result.headExtras).toEqual('<base href="/docs/"><meta charset="utf-8">');
});

test('buildHeadExtras: keeps charset and viewport metas', () => {
  const result = buildHeadExtras({
    inject: {
      headFragments: [
        '<meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width, initial-scale=1.0">',
      ],
    },
  });
  expect(result.headExtras!).toContain('<meta charset="utf-8">');
  expect(result.headExtras!).toContain('name="viewport"');
});

test('buildHeadExtras: rejects CSS escape and comment blacklist bypasses', () => {
  assertThrowsIncludes(
    () =>
      buildHeadExtras({ headExtras: '<style>@\\69mport url(https://evil.example/x.css)</style>' }),
    Error,
    'Unsafe CSS',
  );
  assertThrowsIncludes(
    () =>
      buildHeadExtras({ headExtras: '<style>@im/**/port url(https://evil.example/x.css)</style>' }),
    Error,
    'Unsafe CSS',
  );
  assertThrowsIncludes(
    () =>
      buildHeadExtras({
        headExtras: '<style>body{background:u\\72l(javascript:alert(1))}</style>',
      }),
    Error,
    'Unsafe CSS',
  );
});

test('buildHeadExtras: keeps benign CSS escapes in style content', () => {
  const result = buildHeadExtras({
    headExtras: '<style>.a::before{content:"\\201C"}</style>',
  });
  expect(result.headExtras).toEqual('<style>.a::before{content:"\\201C"}</style>');
});

test('buildHeadExtras: rejects unsafe CSS smuggled inside quoted strings', () => {
  assertThrowsIncludes(
    () =>
      buildHeadExtras({
        headExtras: '<style>.a::after{content:"/* @import url(evil); */"}</style>',
      }),
    Error,
    'Unsafe CSS',
  );
});

test('buildHeadExtras: rejects unterminated CSS comments', () => {
  const error = assertThrowsIncludes(
    () => buildHeadExtras({ headExtras: '<style>.a { color: red; } /* unterminated</style>' }),
    Error,
    'unterminated CSS comment',
  );
  expect((error as OpenElementError).code).toEqual('UNSAFE_HEAD_INJECTION');
});

test('CSS guard parity: style tags and critical inline CSS reach the same verdict', () => {
  const headVerdict = (css: string): { verdict: string; code?: string; message?: string } => {
    try {
      buildHeadExtras({ headExtras: `<style>${css}</style>` });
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

test('buildHeadExtras: headExtras takes precedence over inject', () => {
  const result = buildHeadExtras({
    headExtras: '<meta name="override" />',
    inject: { stylesheets: ['https://example.com/style.css'] },
  });
  expect(result.headExtras).toEqual('<meta name="override" />');
  expect(result.allowHeadExtrasScripts).toEqual(false);
});
