/**
 * The generated-element emitter's result and option contract: the leaf contract
 * plus the appended tail, and the compiler-private options the one emitter
 * reads (root kind, focus/form facts, declared styles, client-only fact,
 * external components).
 *
 * Split out of `emit.ts` (Alpha18 wave 5) as a verbatim move; the entry
 * re-exports this module's surface unchanged.
 */

import type { RootMode } from '@openelement/protocol/part-program';
import type { GeneratedLeafModule, LeafModulePreamble } from '../generated-leaf/generate.ts';
import type { ExternalComponentTarget } from '../generated-leaf/emission-context.ts';
import type { GeneratedElementPlatformProperty } from './contract.ts';

/** One structured descriptor `properties` row, without re-scraping the tail. */
export interface EmittedDescriptorProperty {
  readonly name: string;
  readonly attribute?: string | false;
  readonly reflect?: boolean;
  readonly type?: string;
  readonly defaultText?: string;
}

/** The emitter's result: the leaf contract plus the exact appended tail. */
export interface GeneratedElementModule extends GeneratedLeafModule {
  /** The untouched leaf text the tail was appended to, or null when refused. */
  readonly leaf: string | null;
  /**
   * The appended CE tail, byte-for-byte, or null when the site is absent or the
   * emitter refused. It deliberately has no authored source and no source-map
   * segments; the returned `sourceMap` is the leaf's, unchanged.
   */
  readonly tail: string | null;
  /**
   * The emitted host-wrapper export name (`<root>__ssrHost`), or null when no
   * wrapper was appended. It is the compiler-owned emitted export identity for
   * the DSD host producer: null covers a hostless module (site absent), a
   * light/absent descriptor root, and a shadow root whose leaf emitted no
   * `<root>__ssr` producer. Callers carry this string as build metadata; they
   * must not scan or suffix-derive it from the emitted module.
   */
  readonly ssrHostExport: string | null;
  /** Whether the generated constructor gets the light-root SSR producer. */
  readonly lightSsr: boolean;
  /** The shell factory the emitted descriptor is constructed with. */
  readonly driverFactory?: string;
  /** The emitted descriptor's property rows, in authored order. */
  readonly descriptorProperties?: readonly EmittedDescriptorProperty[];
}

/**
 * Compiler-private record key + local name of the generated host producer's
 * canonical host-attribute projection (M11-2). The shell's seed helper attaches
 * the merged caller+computed pairs under this ONE literal key; the emitted
 * wrapper reads it with the same literal (like the other `__oe_` compiler-owned
 * names, authored identifiers cannot carry the prefix).
 */
export const HOST_ATTRIBUTES_KEY = '__oeHostAttributes';
export const HOST_ATTRIBUTES_VAR = '__oeHostAttrs';

export interface GenerateElementModuleOptions {
  /** Real site admission proved that the authored root has no parameter. */
  readonly allowDirectDriver?: boolean;

  /**
   * The default-exported root component's local name. Required when a site is
   * present; the lane always passes the fact from site admission. A single
   * component module may omit it, which keeps direct emitter tests small.
   */
  readonly rootComponent?: string;
  /**
   * The root mode the lane read from the authored sidecar (`site.ts`
   * `readIslandMetadata`, D-root-source 2026-11-13). Omitted when the author
   * pinned none, in which case the descriptor carries no `root` property and
   * the shell applies its own `light` default.
   */
  readonly root?: RootMode;
  /**
   * The `delegatesFocus` fact the lane read from the authored sidecar.
   * Omitted (or false) when the author pinned none, in which case the
   * descriptor carries no property and the shell applies its own `false`
   * default. `true` without a shadow descriptor root is refused here as well
   * as in the sidecar reader: the shell's descriptor validation would reject
   * the pair at class creation time.
   */
  readonly delegatesFocus?: boolean;
  /**
   * Native DSD boolean options authored on the root
   * `<template shadowrootmode="open|closed" shadowrootclonable
   * shadowrootserializable>` element (ADR-0207 §3). Forwarded to the host
   * producer's typed DSD options set.
   */
  readonly dsd?: {
    readonly clonable?: boolean;
    readonly serializable?: boolean;
  };
  readonly scoped?: true;
  /**
   * The `formAssociated` fact the lane read from the authored sidecar. True
   * writes the descriptor row and lets the shell install the native static and
   * its single ElementInternals owner; false/absent emits nothing.
   */
  readonly formAssociated?: boolean;
  /**
   * The resolved primitive property rows, in sidecar authored order. Omitted
   * (or empty) emits the M09-1a `properties: []` byte-for-byte; a non-empty
   * list is the shell's landed `GeneratedElementProperty` shape, so no shell
   * change is involved.
   */
  readonly properties?: readonly GeneratedElementPlatformProperty[];
  /** The authored source for the leaf source map (required for `sourcesContent`). */
  readonly authoredSource?: string;
  readonly modulePreamble?: LeafModulePreamble;
  /**
   * B2 / ADR-0185 D-2: the host-resolved cross-module component targets this
   * module's JSX references, keyed by the authored import local. Passed straight
   * through to the leaf generator, which owns the import row and the call-site
   * branches. Omitted keeps every byte of a non-composing module exactly.
   */
  readonly externalComponents?: ReadonlyMap<string, ExternalComponentTarget>;
  /**
   * M09-2e / #1803 compiler-private marker: the authored sidecar declares
   * `styles` for a SHADOW root. The producer forwards the runtime `styleLinks`
   * channel for EVERY shadow host since F16 (a nested LIGHT child's sheets are
   * lifted into the template), so this fact no longer gates the channel. It
   * keeps the DECLARED case's fail-closed guard — a declared sheet set that
   * reaches the producer empty is a mixed/partial artifact, not an unstyled
   * app — and the `styleLinks` name-collision check. Omitted keeps every other
   * module's emitted bytes and diagnostics exactly as before this slice.
   */
  readonly styleLinkPrefix?: boolean;
  /**
   * The sidecar's client-only fact (2026-11-20 client style-adoption slice):
   * the build's effective phase — explicit `ssr: false`, or `hydrate: 'only'`,
   * exactly as the lane admission read it. A client-only island has no server
   * render, so its declared sheets are emitted as REAL module-graph imports and
   * carried on the descriptor for the shell to adopt into the root it creates.
   * `ssr: true`/absent (the SSR case) changes no byte.
   */
  readonly clientOnly?: boolean;
  /**
   * The sidecar's declared `.css` specifiers, in authored order, when it
   * declares `styles` at all. Present with an empty list is a FAIL-CLOSED
   * state for a client-only island: the declaration promised a sheet but no
   * static specifier reached the emitter, which would render unstyled. The
   * router scan owns the author-facing shape refusals; this option is the
   * emitter's own closure over the same fact.
   */
  readonly styles?: readonly string[];
  /**
   * Standalone `defineElement` side-effect CSS specifiers, in authored order.
   *
   * Unlike `styles` (a client-only island's host-resolved sheet specifiers
   * whose import is intercepted into sheet objects), these are authored
   * `import './x.css'` paths with no host intercept. The tail imports each
   * with Vite's `?inline` query, wraps the CSS text in a `StyleSheet`, and puts
   * the sheet on the descriptor's `styles` row so the shell adopts it into the
   * light document, open shadow root or closed shadow root.
   */
  readonly standaloneStyles?: readonly string[];
  /**
   * Standalone `defineElement` non-CSS side-effect import statements. Emitted
   * verbatim at the top of the generated leaf module (before the runtime
   * import) so module side effects such as polyfills survive; a mixed module
   * keeps them through its authored base instead.
   */
  readonly standaloneScripts?: readonly string[];
  /**
   * Omit `<Name>__ssr`, `ssrProducer`, and `<Name>__ssrHost` when emitting a
   * browser-only bundle (`clientBundle: true`). Omitted/false preserves all SSR
   * exports byte-for-byte.
   */
  readonly clientBundle?: boolean;
}
