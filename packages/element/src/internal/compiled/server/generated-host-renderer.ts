/**
 * The generated host renderer resolver: the compiler-emitted producer type,
 * the ONE protocol pair table read (the generated entry's registry guard is
 * its only writer), the composition depth bound and the live nested-style-link
 * sink the expander carries.
 *
 * Split out of `public-runtime.ts` (Alpha18 wave-5 size pass); every
 * declaration below is the original file's text, moved verbatim (only the
 * export keywords were added for the pipeline module).
 */
import { SSR_REGISTRY_GENERATED_HOSTS } from '@openelement/protocol/registry-markers';
import { FacadeErrorCode, OpenElementError, raiseFrameworkError } from '../../core/errors.ts';

export type GeneratedSsrConstructor = CustomElementConstructor & {
  __oeTag?: string;
  __ssr?: unknown;
};

function classNameOf(ctor: object): string {
  return (ctor as { name?: string }).name ?? 'anonymous';
}

export function generatedTagOf(ctor: GeneratedSsrConstructor): string | undefined {
  if (typeof ctor.__oeTag === 'string' && ctor.__oeTag !== '') return ctor.__oeTag;
  const registry = typeof customElements === 'undefined' ? undefined : customElements;
  const getName = (
    registry as unknown as
      | { getName?: (value: CustomElementConstructor) => string | null }
      | undefined
  )?.getName;
  if (typeof getName !== 'function') return undefined;
  const name = getName.call(registry, ctor);
  return typeof name === 'string' && name !== '' ? name : undefined;
}

export function compositionDepthError(): OpenElementError {
  return new OpenElementError(
    '[openElement] nested element expansion exceeded the depth bound; cyclic component composition is not renderable.',
    { code: FacadeErrorCode.COMPOSITION_DEPTH, phase: 'ssr' },
  );
}

export function failMissingRenderer(ctor: object, tag: string): never {
  raiseFrameworkError(
    'ssr',
    FacadeErrorCode.PROGRAM_MISSING,
    `[openElement] <${tag}> (${classNameOf(ctor)}) has no generated server renderer. ` +
      'Admit the component for SSR or pass its generated light-root constructor.',
  );
}

/** The compiler-emitted generated host producer the entry's registry guard pairs with a tag. */
export type RegisteredGeneratedHostRenderer = (
  props: Readonly<Record<string, unknown>>,
  lightChildren: string | undefined,
  attributes: readonly (readonly [string, string])[] | undefined,
  styleLinks?: readonly string[],
  /**
   * The render's nested-host expander (P-6). Appended LAST so a producer emitted
   * before this slice — which declares only the four leading parameters — stays a
   * valid implementation: the extra argument is simply ignored.
   */
  nestedHost?: unknown,
) => unknown;

/**
 * Resolve one registered generated host renderer from the ONE protocol pair
 * table the generated entry's registry guard writes
 * (`SSR_REGISTRY_GENERATED_HOSTS`).
 *
 * An absent pair leaves the light-root constructor path available. A malformed
 * table or producer fails closed before choosing another renderer.
 */
export function registeredGeneratedHostRenderer(
  tag: string,
): RegisteredGeneratedHostRenderer | undefined {
  const registry =
    typeof customElements === 'undefined'
      ? undefined
      : (customElements as unknown as Record<string, unknown>);
  const rawTable = registry === undefined ? undefined : registry[SSR_REGISTRY_GENERATED_HOSTS];
  if (rawTable === undefined) return undefined;
  if (!(rawTable instanceof Map)) {
    throw new OpenElementError(
      "[openElement] the SSR registry's generated-host table is malformed " +
        '(expected a Map); the generated entry registry guard is its only writer.',
      { code: FacadeErrorCode.PROGRAM_MISSING, phase: 'ssr' },
    );
  }
  const table = rawTable as Map<string, unknown>;
  if (!table.has(tag)) return undefined;
  const hostRenderer = table.get(tag);
  if (typeof hostRenderer !== 'function') {
    throw new OpenElementError(
      `[openElement] admitted generated host <${tag}> is paired with a ` +
        `${typeof hostRenderer} renderer; the registry guard only writes the ` +
        'compiler-emitted host function.',
      { code: FacadeErrorCode.PROGRAM_MISSING, phase: 'ssr' },
    );
  }
  return hostRenderer as RegisteredGeneratedHostRenderer;
}

/**
 * The stylesheet URLs a DSD template being BUILT must declare (F16).
 *
 * A shadow host's template declares its OWN per-island sheets plus the sheets of
 * every nested LIGHT child that is actually expanded into it: a light root owns no
 * template, so its content lands in the enclosing one and a document-head link
 * cannot reach content inside a shadow tree. A nested SHADOW child declares its
 * links in ITS OWN template and contributes nothing here.
 *
 * The list is LIVE and filled in authored order while the enclosing producer
 * builds its content. That is the only correct moment: a producer is a STRING
 * BUILDER, so once it returns, the template bytes are fixed. The compiler-emitted
 * wrapper evaluates `content:` before it serializes the host, and the nested-host
 * expander handed to that content appends here as each light child expands — so
 * `serializeGeneratedElementHtml` reads the complete list.
 *
 * PRE-FILLING this sink from the render's admission set is what shipped the F16
 * union defect: an app-wide admission set says which tags MAY expand, not which
 * ones ARE in this template, so every shadow template declared every styled island
 * in the application (`/generated` carried 7 marked links for 1 own sheet).
 */
export interface NestedStyleLinkSink {
  /** The live URL list the host producer serializes (own links first). */
  readonly links: readonly string[];
  /** How many resources the list carries. */
  readonly size: number;
  /** Append declared URLs, deduplicated: a sheet is one resource, one link. */
  add(urls: readonly string[] | null | undefined): void;
}

export function createNestedStyleLinkSink(): NestedStyleLinkSink {
  const links: string[] = [];
  const seen = new Set<string>();
  return {
    get links(): readonly string[] {
      return links;
    },
    get size(): number {
      return links.length;
    },
    add(urls: readonly string[] | null | undefined): void {
      if (urls === null || urls === undefined) return;
      for (const url of urls) {
        if (typeof url !== 'string' || url === '' || seen.has(url)) continue;
        seen.add(url);
        links.push(url);
      }
    },
  };
}

export type NestedStyleDestination = 'document' | 'shadow';

/** The live sink a render's expander carries, or undefined when it has none. */
export function nestedStyleSinkOf(expander: unknown): NestedStyleLinkSink | undefined {
  return (expander as { nestedStyleSink?: NestedStyleLinkSink } | undefined)?.nestedStyleSink;
}
