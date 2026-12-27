import { isDeepStrictEqual } from 'node:util';
import { expect, test } from 'vitest';
import { type ListPattern, URLPatternList } from '@openelement/url-pattern-list';

if (typeof globalThis.URLPattern !== 'function') {
  throw new TypeError(
    'URLPatternList tests require the Web Standard URLPattern API, which is unavailable in this runtime.',
  );
}
const NativeURLPattern = globalThis.URLPattern;

/** Build a list from entry pairs (the package registers via addPattern). */
function listFromEntries<T>(entries: Iterable<readonly [ListPattern, T]>): URLPatternList<T> {
  const list = new URLPatternList<T>();
  for (const [pattern, value] of entries) list.addPattern(pattern, value);
  return list;
}

const constructors = [['native', NativeURLPattern] as const];

for (const [name, Pattern] of constructors) {
  test(`URLPatternList ${name}: complete results and identity against ordered oracle`, () => {
    const patterns = [
      '/',
      '/static',
      '/:id',
      '/a/:first/:second',
      '/assets/:path*',
      '/x/:id(\\d+)',
      '/a{/:id}?',
      '/a/:id+',
      '/a/:id*',
      '/a/\\:literal',
      '/東京',
      '/x/%2F',
      '/shared/prefix/miss',
      '/shared/prefix/:id',
      '/shared/prefix/hit',
      '*',
      '/:__proto__/:constructor',
      '/a//b',
      '/a/',
      '/a/:x([a-z]+)',
    ].map((pathname) => new Pattern({ pathname }));
    patterns.push(new Pattern({ pathname: '/static', search: '', hash: '', port: '' }));
    patterns.push(
      new Pattern({
        protocol: 'https',
        hostname: ':sub.example.com',
        pathname: '/:id',
        search: 'q=:q',
        hash: ':hash',
      }),
    );
    const inputs = [
      '/',
      '/static',
      '/a',
      '/a/b',
      '/a/b/c',
      '/a//b',
      '/a/',
      '/a/:literal',
      '/x/123',
      '/x/abc',
      '/assets',
      '/assets/a/b',
      '/東京',
      '/x/%2F',
      '/x/%252F',
      '/x/%',
      '/shared/prefix/hit',
      '/shared/prefix/no',
      '/missing?q=&q=2#h',
      'https://sub.example.com/a?q=1#h',
    ];
    // Every pair, both orders, including duplicate patterns with distinct values.
    for (const first of patterns) {
      for (const second of patterns) {
        const entries = [
          [first, {}],
          [second, {}],
        ] as const;
        const list = listFromEntries(entries);
        for (const input of inputs) {
          const url = new URL(input, 'https://example.com');
          // Upstream-aligned contract: when match() is given a baseURL, exec
          // receives it too, so result.inputs carries the caller's arguments.
          const expected = entries
            .map(([pattern, value]) => ({
              result: pattern.exec(url.href, 'https://example.com'),
              value,
            }))
            .find((r) => r.result);
          const expectedNoBase = entries
            .map(([pattern, value]) => ({
              result: pattern.exec(url.href),
              value,
            }))
            .find((r) => r.result);
          const actual = list.match(input, 'https://example.com');
          expect(
            actual?.result ?? null,
            `${name}: ${first.pathname}, ${second.pathname}, ${input}`,
          ).toEqual(expected?.result ?? null);
          expect(actual?.value).toBe(expected?.value);
          expect(list.match(url)?.result ?? null).toEqual(expectedNoBase?.result ?? null);
        }
      }
    }
  });

  test(`URLPatternList ${name}: ignoreCase and empty URL components`, () => {
    const CasePattern = Pattern as unknown as new (
      init: URLPatternInit,
      options: { ignoreCase: boolean },
    ) => URLPattern;
    const entries = [
      [new CasePattern({ pathname: '/Case' }, { ignoreCase: true }), 1],
      [new Pattern({ pathname: '/case', search: '', hash: '', port: '' }), 2],
    ] as const;
    const list = listFromEntries(entries);
    for (const input of [
      'https://example.com/case',
      'https://example.com/CASE?q=1',
      'http://example.com:80/case#',
      'http://example.com:81/case',
    ]) {
      const expected = entries.find(([p]) => p.exec(new URL(input).href));
      expect(list.match(input)?.value).toEqual(expected?.[1]);
      expect(list.match(input)?.result).toEqual(expected?.[0].exec(new URL(input).href));
    }
  });

  test(`URLPatternList ${name}: seeded literal/conservative permutations`, () => {
    const seed = 1324;
    let state = seed;
    const next = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0);
    for (let iteration = 0; iteration < 150; iteration++) {
      const entries = Array.from({ length: 20 }, (_, id) => {
        const pathname = next() % 3 === 0 ? '/shared/:id' : `/shared/${next() % 30}`;
        return [new Pattern({ pathname }), id] as const;
      });
      const input = `https://example.com/shared/${next() % 35}`;
      const mismatch = (candidate: typeof entries) => {
        const actual = listFromEntries(candidate).match(input);
        const expected = candidate
          .map(([pattern, value]) => ({
            result: pattern.exec(input),
            value,
          }))
          .find((entry) => entry.result);
        // Deep equality, not JSON text: the list builds its result object in
        // a different key order (and with a different top-level prototype)
        // than native URLPattern.exec, and neither is part of the result
        // contract. Spreading normalizes the top level; nested component
        // objects compare strictly.
        const plain = (result: URLPatternResult | null | undefined) =>
          result ? { ...result } : null;
        return (
          actual?.value !== expected?.value ||
          !isDeepStrictEqual(plain(actual?.result), plain(expected?.result))
        );
      };
      // Deletion shrinking keeps the original input/seed and reduces the route
      // sequence to a 1-minimal reproducer without changing record identities.
      let minimal = entries;
      if (mismatch(entries)) {
        for (let index = 0; index < minimal.length;) {
          const candidate = minimal.filter((_, i) => i !== index);
          if (mismatch(candidate)) {
            minimal = candidate;
            index = 0;
          } else index++;
        }
      }
      expect(
        mismatch(minimal),
        `seed=${seed} iteration=${iteration} input=${input} patterns=${JSON.stringify(
          minimal.map(([p, value]) => ({ pathname: p.pathname, value })),
        )}`,
      ).toEqual(false);
    }
  });
}

test('URLPatternList invalid URL boundary is consistent for empty and populated lists', () => {
  for (const entries of [[], [[new NativeURLPattern({ pathname: '*' }), 1] as const]]) {
    const list = listFromEntries(entries);
    expect(() => list.match('/relative')).toThrow(TypeError);
    expect(() => list.match('http://[')).toThrow(TypeError);
    expect(list.match('https://example.com')?.value ?? null).toEqual(entries.length ? 1 : null);
  }
});

test('admitted route patterns match the native URLPattern oracle', () => {
  for (const pathname of [
    '/',
    '/:id',
    '/a/:x*',
    '/a/:x(\\d+)',
    '/a{/:x}?',
    '/東京',
    '/:__proto__',
    '/a//b',
  ]) {
    for (const path of ['/', '/a', '/a/123', '/a/b/c', '/a//b', '/東京', '/%2F', '/%E0%A4%A']) {
      const input = new URL(path, 'https://example.com').href;
      expect(
        listFromEntries([[new NativeURLPattern({ pathname }), 1]]).match(input)?.value ?? null,
        `${pathname} ${input}`,
      ).toEqual(new NativeURLPattern({ pathname }).exec(input) ? 1 : null);
    }
  }
});
