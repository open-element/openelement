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
type PatternOptions = { ignoreCase?: boolean };
type PatternComponent =
  | 'protocol'
  | 'username'
  | 'password'
  | 'hostname'
  | 'port'
  | 'pathname'
  | 'search'
  | 'hash';
type ComponentSnapshot = Record<PatternComponent, string>;
type InputMember =
  | 'baseURL'
  | 'hash'
  | 'hostname'
  | 'password'
  | 'pathname'
  | 'port'
  | 'protocol'
  | 'search'
  | 'username';
type InputSnapshot = Record<InputMember, string | undefined>;
type PatternInput = string | URL | PatternInit;
type PatternResult = {
  pathname: { input: string; groups: Record<string, string | undefined> };
  inputs: unknown[];
} | null;

interface PolyfillPattern {
  readonly protocol: string;
  readonly username: string;
  readonly password: string;
  readonly hostname: string;
  readonly port: string;
  readonly pathname: string;
  readonly search: string;
  readonly hash: string;
  test(input?: PatternInput, baseURL?: string): boolean;
  exec(input?: PatternInput, baseURL?: string): PatternResult;
}

const PolyfillCtor = Polyfill as unknown as new (
  init?: PatternInput,
  baseURLOrOptions?: string | PatternOptions,
  options?: PatternOptions,
) => PolyfillPattern;

/** First pathname segment every transformed pattern and input gains. */
const SENTINEL = '/__oe__';

const PATTERN_COMPONENTS: readonly PatternComponent[] = [
  'protocol',
  'username',
  'password',
  'hostname',
  'port',
  'pathname',
  'search',
  'hash',
];

// Web IDL reads dictionary members in lexicographic order at the API boundary,
// so a dictionary input is read in that order, and the snapshot handed back as
// `inputs` is written in URL-component order like native URLPattern.
const INPUT_READ_ORDER: readonly InputMember[] = [
  'baseURL',
  'hash',
  'hostname',
  'password',
  'pathname',
  'port',
  'protocol',
  'search',
  'username',
];
const INPUT_RESULT_ORDER: readonly InputMember[] = [
  'protocol',
  'username',
  'password',
  'hostname',
  'port',
  'pathname',
  'search',
  'hash',
  'baseURL',
];

/** Snapshot a URLPatternInit (or URL, which exposes the same members). */
function snapshotInput(input: object): InputSnapshot {
  const raw = {} as Record<InputMember, string | undefined>;
  for (const member of INPUT_READ_ORDER) {
    const value = (input as Record<string, unknown>)[member];
    raw[member] = value === undefined ? undefined : `${value}`;
  }
  const snapshot = {} as InputSnapshot;
  for (const member of INPUT_RESULT_ORDER) {
    // Native URLPattern exposes every URLPatternInit member on result.inputs
    // (absent members are present with value undefined), in URL-component
    // order with baseURL last. Keep that shape instead of dropping absent keys.
    snapshot[member] = raw[member];
  }
  return snapshot;
}

/** A base URL whose leading segment absorbs the sentinel alongside the input. */
function sentinelBaseURL(base: string): string {
  const url = new URL(base);
  url.pathname = `${SENTINEL}${url.pathname}`;
  return url.href;
}

type SentinelCall = { pattern: PolyfillPattern; input: string | PatternInit; inputs: unknown[] };

/**
 * urlpattern-polyfill diverges from native URLPattern around `//` pathnames:
 * it canonicalizes an input pathname through `new URL(pathname, 'https://example.com')`,
 * so a leading `//` is read as an authority and the pathname collapses to `/`
 * (or to the tail after the pseudo-host). Native keeps the pathname `//a`, so
 * `{ pathname: '//products' }` matches `https://host//products`, `{ pathname: '*' }`
 * captures `//a` whole, `{ pathname: '/*' }` captures `/a`, and `{ pathname: '/' }`
 * does not match `https://host//a`. Route paths are literal pathnames in this
 * framework (a `//double` route is reachable on native runtimes), and
 * `@openelement/url-pattern-list` calls `exec({ pathname })` with a dictionary
 * input, so all three input forms must be repaired.
 *
 * The installed constructor repairs the divergence by giving both the pattern
 * pathname and the input pathname a first segment (`/__oe__` + pathname) before
 * delegating: `//a` becomes `/__oe__//a`, which is no longer protocol-relative
 * and survives canonicalization. Because only a literal leading segment is
 * added to both sides, match verdicts and capture groups are unchanged; the
 * result's `pathname.input` is restored to the original spelling. A `*` pattern
 * becomes `/__oe__*`, which still captures the whole original pathname.
 *
 * The sentinel pattern is rebuilt from a snapshot of every resolved component
 * getter (not from `#init`, which is absent for string/URL construction and
 * loses hostname/protocol/search/hash/baseURL constraints) and the constructor
 * options, so constraints and `ignoreCase` survive reconstruction. This applies
 * to EVERY pattern shape (including pathnames that start with a named group,
 * regex or modifier rather than `/` or `*`): only a `//`-leading input takes
 * the sentinel path, and prefixing the same literal segment to both sides
 * preserves match verdicts and capture groups. Inputs that are not
 * `//`-leading delegate untouched (with their object inputs normalized to the
 * native `inputs` snapshot shape).
 */
export class ServerURLPattern extends PolyfillCtor {
  readonly #snapshot: ComponentSnapshot;
  readonly #options: PatternOptions;
  #sentinelPattern: PolyfillPattern | undefined;

  constructor(
    init?: PatternInput,
    baseURLOrOptions?: string | PatternOptions,
    options?: PatternOptions,
  ) {
    // Polyfill 10.1.0 (and native) read the second argument as the base URL
    // only when it is a string; otherwise it is the options bag, with a third
    // options argument after `(string, baseURL)`.
    const secondIsBase = typeof baseURLOrOptions === 'string';
    super(init, baseURLOrOptions, secondIsBase ? options : undefined);
    const optionArg = secondIsBase ? options : baseURLOrOptions;
    const ignoreCase =
      typeof optionArg === 'object' && optionArg !== null && optionArg.ignoreCase === true;
    const snapshot = {} as ComponentSnapshot;
    for (const component of PATTERN_COMPONENTS) snapshot[component] = this[component];
    this.#snapshot = snapshot;
    this.#options = { ignoreCase };
  }

  #sentinel(): PolyfillPattern {
    this.#sentinelPattern ??= new PolyfillCtor(
      { ...this.#snapshot, pathname: `${SENTINEL}${this.#snapshot.pathname}` },
      this.#options,
    );
    return this.#sentinelPattern;
  }

  #prepareString(input: string, baseURL: string | undefined): SentinelCall | undefined {
    if (baseURL !== undefined && typeof baseURL !== 'string') return undefined;
    let url: URL;
    try {
      url = new URL(input, baseURL);
    } catch {
      return undefined;
    }
    if (!url.pathname.startsWith('//')) return undefined;
    const sentinelUrl = new URL(url.href);
    sentinelUrl.pathname = `${SENTINEL}${url.pathname}`;
    return {
      pattern: this.#sentinel(),
      input: sentinelUrl.href,
      inputs: baseURL === undefined ? [input] : [input, baseURL],
    };
  }

  #prepareObject(input: object): SentinelCall | undefined {
    let snapshot: InputSnapshot;
    try {
      snapshot = snapshotInput(input);
    } catch {
      return undefined;
    }
    const pathname = snapshot.pathname;
    const base = snapshot.baseURL;
    if (pathname !== undefined) {
      // An explicit absolute pathname (`//a`) is the common dictionary case:
      // the transformed dictionary keeps every other component and baseURL.
      if (pathname.startsWith('//')) {
        return {
          pattern: this.#sentinel(),
          input: { ...snapshot, pathname: `${SENTINEL}${pathname}` },
          inputs: [snapshot],
        };
      }
      // A single-slash pathname is never collapsed by the polyfill; only a
      // relative pathname resolved against a `//`-leading base can become one.
      if (pathname.startsWith('/') || base === undefined) return undefined;
      let baseUrl: URL;
      try {
        baseUrl = new URL(base);
        if (!baseUrl.pathname.startsWith('//')) return undefined;
        if (!new URL(pathname, baseUrl).pathname.startsWith('//')) return undefined;
      } catch {
        return undefined;
      }
      // Prepend the sentinel to the base's pathname: relative resolution then
      // produces `/__oe__` + the original effective pathname, with all other
      // inherited components and the input's own overrides unchanged.
      return {
        pattern: this.#sentinel(),
        input: { ...snapshot, baseURL: sentinelBaseURL(base) },
        inputs: [snapshot],
      };
    }
    // Without an explicit pathname, the base supplies it only while protocol,
    // hostname and port are also absent; mirror that inheritance rule so base
    // components and input overrides stay exactly as the polyfill would see them.
    if (
      base === undefined ||
      snapshot.protocol !== undefined ||
      snapshot.hostname !== undefined ||
      snapshot.port !== undefined
    ) {
      return undefined;
    }
    let baseUrl: URL;
    try {
      baseUrl = new URL(base);
    } catch {
      return undefined;
    }
    if (!baseUrl.pathname.startsWith('//')) return undefined;
    return {
      pattern: this.#sentinel(),
      input: { ...snapshot, baseURL: sentinelBaseURL(base) },
      inputs: [snapshot],
    };
  }

  #prepare(input: PatternInput | undefined, baseURL: string | undefined): SentinelCall | undefined {
    if (typeof input === 'string') return this.#prepareString(input, baseURL);
    if (input === undefined) return undefined;
    const candidate: unknown = input;
    if (typeof candidate !== 'object' || candidate === null) return undefined;
    // A baseURL argument accompanies only a string input in the URLPattern API;
    // hand dictionary/URL inputs with a baseURL to the polyfill so it throws as
    // before instead of silently rewriting the call.
    if (baseURL !== undefined) return undefined;
    return this.#prepareObject(candidate);
  }

  override test(input?: PatternInput, baseURL?: string): boolean {
    const sentinel = this.#prepare(input, baseURL);
    return sentinel === undefined
      ? super.test(input, baseURL)
      : sentinel.pattern.test(sentinel.input);
  }

  override exec(input?: PatternInput, baseURL?: string): PatternResult {
    const sentinel = this.#prepare(input, baseURL);
    if (sentinel === undefined) {
      const result = super.exec(input, baseURL);
      if (result !== null && result !== undefined && typeof input === 'object' && input !== null) {
        try {
          result.inputs = [snapshotInput(input)];
        } catch {
          // Keep the polyfill's inputs when the caller's getters throw on the
          // second read; the match verdict was already decided above.
        }
      }
      return result;
    }
    const result = sentinel.pattern.exec(sentinel.input);
    if (result === null) return null;
    if (result.pathname.input.startsWith(SENTINEL)) {
      result.pathname.input = result.pathname.input.slice(SENTINEL.length);
    }
    result.inputs = sentinel.inputs;
    return result;
  }
}

if (typeof globalThis.URLPattern !== 'function') {
  (globalThis as unknown as { URLPattern: unknown }).URLPattern = ServerURLPattern;
}
