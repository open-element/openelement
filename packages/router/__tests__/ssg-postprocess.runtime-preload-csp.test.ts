/**
 * Runtime modulepreload injection and CSP meta injection rows.
 *
 * Split from `ssg-postprocess.test.ts` (Alpha18 wave 3b): the tests are moved
 * verbatim (their names are unchanged); shared fixtures live in
 * `ssg-postprocess-testlib.ts`.
 */

import { constants, mkdirSync, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { expect, test, vi } from 'vitest';
import { finalizeHtmlDocuments } from '../src/vite/internal/ssg/index.ts';
import { postProcessClientIslandBuild } from '../src/vite/internal/ssg/build-postprocess.ts';
import { join } from 'node:path';
import {
  PROJECTION_MANIFEST,
  PROJECTION_RUNTIME_PRELOADS,
  cleanup,
  ctxView,
  makeTempDir,
  writeProjectionPages,
} from './ssg-postprocess-testlib.ts';

vi.mock('node:fs', { spy: true });

test('#1544/B2: the runtime modulepreload lands on the island-bearing page only, and a re-run does not duplicate it', async () => {
  const tmp = makeTempDir();
  try {
    const dist = join(tmp, 'dist');
    writeProjectionPages(dist);
    vi.mocked(readFileSync).mockClear();
    vi.mocked(openSync).mockClear();
    await postProcessClientIslandBuild(
      ctxView(PROJECTION_MANIFEST, tmp),
      PROJECTION_RUNTIME_PRELOADS,
    );
    const canonicalDist = realpathSync(dist);
    const openedPages = vi
      .mocked(openSync)
      .mock.calls.filter(
        ([path, flags]) =>
          String(path).startsWith(canonicalDist) &&
          typeof flags === 'number' &&
          (flags & (constants.O_WRONLY | constants.O_RDWR)) === 0,
      )
      .map(([path]) => path);
    expect(openedPages.sort()).toEqual([
      join(canonicalDist, 'guide', 'page.html'),
      join(canonicalDist, 'index.html'),
    ]);
    expect(
      vi.mocked(readFileSync).mock.calls.filter(([file]) => typeof file === 'number'),
    ).toHaveLength(2);
    await postProcessClientIslandBuild(
      ctxView(PROJECTION_MANIFEST, tmp),
      PROJECTION_RUNTIME_PRELOADS,
    );
    const homeHtml = readFileSync(join(dist, 'index.html'), 'utf8');
    expect(homeHtml.match(/rel="modulepreload"/g)?.length).toEqual(1);
    expect(homeHtml).toContain(
      '<link rel="modulepreload" href="/client/islands/element-runtime-Bh4sh.js" media="(scripting: enabled)" data-open-element-runtime-preload>',
    );
    expect(
      readFileSync(join(dist, 'guide', 'page.html'), 'utf8').includes('modulepreload'),
    ).toEqual(false);
  } finally {
    cleanup(tmp);
  }
});

test.each(['visible', 'media'] as const)(
  '#1544/B2: %s waits for the browser scheduler before fetching the runtime',
  async (strategy) => {
    const root = makeTempDir();
    try {
      const dist = join(root, 'dist');
      writeProjectionPages(dist);
      const context = ctxView(PROJECTION_MANIFEST, root);
      await postProcessClientIslandBuild(
        {
          ...context,
          clientAssetManifest: {
            ...PROJECTION_MANIFEST,
            islands: {
              'open-counter': { ...PROJECTION_MANIFEST.islands['open-counter']!, strategy },
            },
          },
        },
        PROJECTION_RUNTIME_PRELOADS,
      );
      expect(readFileSync(join(dist, 'index.html'), 'utf8')).not.toContain('modulepreload');
    } finally {
      cleanup(root);
    }
  },
);

test('#1544/B2: a zero-island build needs no runtime chunk and therefore injects nothing', async () => {
  // The `shared` set is empty because no island ships: the pass must not fail
  // closed for a runtime chunk nothing would preload.
  const tmp = makeTempDir();
  try {
    const dist = join(tmp, 'dist');
    mkdirSync(join(dist, 'guide'), { recursive: true });
    writeFileSync(
      join(dist, 'guide', 'page.html'),
      '<html><head></head><body><p>no islands here</p></body></html>',
    );
    await postProcessClientIslandBuild({
      ...ctxView({ ...PROJECTION_MANIFEST, shared: [] }, tmp),
      islands: [],
    });
    expect(
      readFileSync(join(dist, 'guide', 'page.html'), 'utf8').includes('modulepreload'),
    ).toEqual(false);
  } finally {
    cleanup(tmp);
  }
});

test('#1544/B2: in a mixed app a native-only page receives no Element runtime preload', async () => {
  const tmp = makeTempDir();
  try {
    const dist = join(tmp, 'dist');
    writeProjectionPages(dist);
    writeFileSync(
      join(dist, 'foreign.html'),
      '<html><head></head><foreign-card></foreign-card></html>',
    );
    const context = ctxView(
      {
        ...PROJECTION_MANIFEST,
        islands: {
          ...PROJECTION_MANIFEST.islands,
          'foreign-card': { file: '/client/islands/island-native-Cd34.js', strategy: 'idle' },
        },
      },
      tmp,
    );
    context.islands.push({ tagName: 'foreign-card' });
    await postProcessClientIslandBuild(context, PROJECTION_RUNTIME_PRELOADS);
    expect(readFileSync(join(dist, 'index.html'), 'utf8')).toContain(
      'data-open-element-runtime-preload',
    );
    expect(readFileSync(join(dist, 'foreign.html'), 'utf8')).not.toContain('modulepreload');
  } finally {
    cleanup(tmp);
  }
});

test('finalizeHtmlDocuments (CSP) adds a head policy and preserves declarative shadow DOM', () => {
  const tmp = makeTempDir();
  try {
    const htmlPath = join(tmp, 'index.html');
    const body =
      '<body><docs-home><template shadowrootmode="open"><app-layout>' +
      '<template shadowrootmode="open"><nav>Home</nav></template></app-layout>' +
      '</template></docs-home></body></html>';
    writeFileSync(htmlPath, `<!DOCTYPE html><html><head></head>${body}`);

    finalizeHtmlDocuments(tmp, { csp: { policy: "default-src 'self'; script-src 'self'" } });

    const content = readFileSync(htmlPath, 'utf8');
    expect(content.slice(0, content.indexOf('</head>'))).toContain(
      '<meta http-equiv="Content-Security-Policy" content="default-src &#39;self&#39;; script-src &#39;self&#39;">',
    );
    expect(content.slice(content.indexOf('<body>'))).toBe(body);
    expect(content).not.toContain('<script');
  } finally {
    cleanup(tmp);
  }
});

test('finalizeHtmlDocuments (CSP) refuses report-only, because a meta cannot carry it', () => {
  // `<meta http-equiv>` has no report-only pragma: the static bytes have no way
  // to deliver `Content-Security-Policy-Report-Only`. Writing the name into the
  // attribute anyway produced a tag browsers ignore — a monitoring configuration
  // that silently monitors nothing — so the shape is refused with a code that
  // names the deliveries which do support it.
  const tmp = makeTempDir();
  try {
    const htmlPath = join(tmp, 'index.html');
    writeFileSync(htmlPath, '<html><head></head><body></body></html>');

    expect(() =>
      finalizeHtmlDocuments(tmp, { csp: { policy: "default-src 'self'", reportOnly: true } }),
    ).toThrowError(/OE_SSG_CSP_META_UNSUPPORTED|report-only CSP has no static delivery/);
    const content = readFileSync(htmlPath, 'utf8');
    expect(content, 'nothing was injected').not.toContain('Content-Security-Policy');
  } finally {
    cleanup(tmp);
  }
});

test('finalizeHtmlDocuments (CSP) refuses directives a meta-delivered policy ignores', () => {
  // frame-ancestors / report-uri / report-to / sandbox are ignored in a
  // meta-delivered policy: shipping them would read as enforced and not be.
  for (const directive of ['frame-ancestors', 'report-uri', 'report-to', 'sandbox']) {
    const tmp = makeTempDir();
    try {
      const htmlPath = join(tmp, 'index.html');
      writeFileSync(htmlPath, '<html><head></head><body></body></html>');
      expect(
        () =>
          finalizeHtmlDocuments(tmp, {
            csp: { policy: `default-src 'self'; ${directive} 'none'` },
          }),
        directive,
      ).toThrowError(/no static delivery|ignores them|OE_SSG_CSP_META_UNSUPPORTED/);
      expect(readFileSync(htmlPath, 'utf8'), directive).not.toContain('Content-Security-Policy');
    } finally {
      cleanup(tmp);
    }
  }
  // A policy a meta CAN carry still lands.
  const tmp = makeTempDir();
  try {
    const htmlPath = join(tmp, 'index.html');
    writeFileSync(htmlPath, '<html><head></head><body></body></html>');
    finalizeHtmlDocuments(tmp, { csp: { policy: "default-src 'self'; script-src 'self'" } });
    expect(readFileSync(htmlPath, 'utf8')).toContain('Content-Security-Policy');
  } finally {
    cleanup(tmp);
  }
});

test('finalizeHtmlDocuments (CSP) escapes double quotes in policy', () => {
  const tmp = makeTempDir();
  try {
    const htmlPath = join(tmp, 'index.html');
    writeFileSync(htmlPath, '<html><head></head><body></body></html>');

    finalizeHtmlDocuments(tmp, {
      csp: { policy: `default-src 'self'; script-src "unsafe-inline"` },
    });

    const content = readFileSync(htmlPath, 'utf8');
    expect(content).toContain('&quot;');
  } finally {
    cleanup(tmp);
  }
});

test('finalizeHtmlDocuments (CSP) does not duplicate on repeated calls', () => {
  const tmp = makeTempDir();
  try {
    const htmlPath = join(tmp, 'index.html');
    writeFileSync(htmlPath, '<html><head></head><body></body></html>');

    finalizeHtmlDocuments(tmp, { csp: { policy: "default-src 'self'" } });
    finalizeHtmlDocuments(tmp, { csp: { policy: "default-src 'self'" } });

    const content = readFileSync(htmlPath, 'utf8');
    const count = (content.match(/Content-Security-Policy/g) || []).length;
    expect(count).toEqual(1);
  } finally {
    cleanup(tmp);
  }
});

test('finalizeHtmlDocuments (CSP) handles HTML without <head> tag', () => {
  const tmp = makeTempDir();
  try {
    const htmlPath = join(tmp, 'no-head.html');
    writeFileSync(htmlPath, '<html><body><p>No head</p></body></html>');

    finalizeHtmlDocuments(tmp, { csp: { policy: "default-src 'self'" } });

    const content = readFileSync(htmlPath, 'utf8');
    expect(content).toContain('Content-Security-Policy');
  } finally {
    cleanup(tmp);
  }
});

test('finalizeHtmlDocuments (CSP) handles HTML starting with <!DOCTYPE>', () => {
  const tmp = makeTempDir();
  try {
    const htmlPath = join(tmp, 'doctype.html');
    writeFileSync(htmlPath, '<!DOCTYPE html><html><body></body></html>');

    finalizeHtmlDocuments(tmp, { csp: { policy: "default-src 'self'" } });

    const content = readFileSync(htmlPath, 'utf8');
    expect(content).toContain('Content-Security-Policy');
  } finally {
    cleanup(tmp);
  }
});

test('finalizeHtmlDocuments (CSP) warns when nonce=true (SSG rejects nonce — behavior unchanged)', () => {
  const tmp = makeTempDir();
  try {
    const htmlPath = join(tmp, 'nonce.html');
    writeFileSync(htmlPath, '<html><head></head><body></body></html>');

    const origWarn = console.warn;
    let warnMsg = '';
    console.warn = (...args: unknown[]) => {
      warnMsg = args.join(' ');
    };

    finalizeHtmlDocuments(tmp, {
      csp: { policy: "default-src 'self'", reportOnly: false, nonce: true },
    });

    console.warn = origWarn;
    expect(warnMsg, 'Should warn about nonce not supported').toContain('nonce');
    // The rejection is real: no nonce attribute may reach the static output.
    expect(
      readFileSync(htmlPath, 'utf8').includes('nonce='),
      'SSG output must not carry a nonce attribute',
    ).toBeFalsy();
  } finally {
    cleanup(tmp);
  }
});

test('finalizeHtmlDocuments (CSP) skips non-HTML files', () => {
  const tmp = makeTempDir();
  try {
    const htmlPath = join(tmp, 'index.html');
    const txtPath = join(tmp, 'readme.txt');
    writeFileSync(htmlPath, '<html><head></head><body></body></html>');
    writeFileSync(txtPath, 'Not HTML');

    finalizeHtmlDocuments(tmp, { csp: { policy: "default-src 'self'" } });

    const txtContent = readFileSync(txtPath, 'utf8');
    expect(txtContent, 'Non-HTML files should not be modified').toEqual('Not HTML');
  } finally {
    cleanup(tmp);
  }
});
