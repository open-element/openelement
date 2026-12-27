// Server-only polyfill boundary: install globalThis.URLPattern only when the
// runtime lacks native URLPattern (e.g. Node 22.12), never overwriting native.
// Loaded by http-middleware.ts (the WinterCG route middleware boundary) and
// never by url-pattern-router.ts, router.ts or router-client.ts, so browser
// bundles and the pure matching entries carry zero polyfill bytes.
// Retirement condition (P5): delete this module and the urlpattern-polyfill
// dependency once the minimum supported Node floor ships native URLPattern.
// Import the non-global entry so its ambient declarations cannot collide with
// the DOM and Node URLPattern declarations in application type checking.
import { URLPattern as Polyfill } from 'urlpattern-polyfill/urlpattern';

type PatternInit = Record<string, string | undefined>;
type PatternResult = {
  pathname: { input: string; groups: Record<string, string | undefined> };
  inputs: unknown[];
} | null;

interface PolyfillPattern {
  readonly pathname: string;
  test(input?: string | URL, baseURL?: string): boolean;
  exec(input?: string | URL, baseURL?: string): PatternResult;
}

const PolyfillCtor = Polyfill as unknown as new (
  init?: PatternInit | string,
  baseURL?: string,
) => PolyfillPattern;

/**
 * urlpattern-polyfill diverges from native URLPattern around `//`
 * pathnames: native `new URLPattern({ pathname: '//products' })` matches
 * `https://host//products` and `{ pathname: '/' }` does not match
 * `https://host//a`; the polyfill gets both wrong (it collapses the
 * input's leading `//`). Route paths are literal pathnames in this
 * framework (a `//double` route is reachable on native runtimes), so the
 * installed constructor repairs that divergence: when the input pathname
 * starts with `//`, pattern and input both gain a sentinel first segment
 * (`/__oe__` + pathname) before delegating, which preserves match
 * verdicts and capture groups; the result's pathname input is restored
 * to the original spelling. Every other input delegates untouched.
 */
class ServerURLPattern extends PolyfillCtor {
  readonly #init: PatternInit | undefined;

  constructor(init?: PatternInit | string, baseURL?: string) {
    super(init, baseURL);
    this.#init = typeof init === 'object' ? init : undefined;
  }

  #sentinel(
    input: string | URL | undefined,
    baseURL: string | undefined,
  ): { pattern: PolyfillPattern; url: URL } | undefined {
    if (!this.pathname.startsWith('/') || input === undefined) return undefined;
    let url: URL;
    try {
      url = input instanceof URL ? new URL(input.href) : new URL(input, baseURL);
    } catch {
      return undefined;
    }
    if (!url.pathname.startsWith('//')) return undefined;
    const pattern = new PolyfillCtor({
      ...this.#init,
      pathname: `/__oe__${this.pathname}`,
    });
    url.pathname = `/__oe__${url.pathname}`;
    return { pattern, url };
  }

  override test(input?: string | URL, baseURL?: string): boolean {
    const sentinel = this.#sentinel(input, baseURL);
    return sentinel ? sentinel.pattern.test(sentinel.url) : super.test(input, baseURL);
  }

  override exec(input?: string | URL, baseURL?: string): PatternResult {
    const sentinel = this.#sentinel(input, baseURL);
    if (!sentinel) return super.exec(input, baseURL);
    const result = sentinel.pattern.exec(sentinel.url);
    if (!result) return null;
    result.pathname.input = result.pathname.input.slice('/__oe__'.length);
    result.inputs = [input];
    return result;
  }
}

if (typeof globalThis.URLPattern !== 'function') {
  (globalThis as unknown as { URLPattern: unknown }).URLPattern = ServerURLPattern;
}
