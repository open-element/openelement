/** Island metadata vocabulary: the scanned island record and the platform facts a typed props member cannot express. */
import type { IslandDecl } from '@openelement/protocol/ssg';
import type { IslandDeliveryStrategy } from './delivery.ts';
import type { GeneratedElementHostIdentity } from './generated-element-host-metadata.ts';

/**
 * One parsed sidecar property entry: the platform facts a typed props member
 * cannot express. The name/type authority is the root component's typed props
 * parameter; the build metadata carries the resolved attribute channel (a
 * missing `attribute` key is already camel-to-kebab'd here) so the compiler
 * lane and the static scan compare one vocabulary.
 */
export interface LocalIslandPropertyConfig {
  /** Resolved attribute name, or null for a property-only channel. */
  attribute: string | null;
  /**
   * True when the sidecar spells `attribute` explicitly. Non-primitive
   * property-only rows require the explicit `false`; an omitted key would
   * derive a kebab attribute and open the JSON-attribute path.
   */
  attributeExplicit: boolean;
  /** Reflect property writes back to the attribute. */
  reflect: boolean;
  /** Declared default (primitive literal, literal graph, or trustedHtml literal). */
  default?: LocalIslandPropertyDefault;
}

/**
 * The statically provable sidecar default vocabulary: a primitive, a bounded
 * recursively literal array/object graph, or the literal HTML string of a
 * canonical `trustedHtml('<literal>')` default. The compiler lane pairs the
 * trustedHtml tag with a `TrustedHtml`-typed member and brands it in the shell.
 */
export type LocalIslandPropertyDefault =
  | string
  | number
  | boolean
  | null
  | readonly LocalIslandPropertyDefault[]
  | { readonly [key: string]: LocalIslandPropertyDefault }
  | { readonly trustedHtml: string };

/** Local island metadata indexed by tag name. */
export interface LocalIslandMeta {
  tagName: string;
  filePath: string;
  ssr?: boolean;
  dsd?: boolean;
  hydrate?: IslandDeliveryStrategy;
  /** Required when hydrate is media; kept as build metadata, not runtime. */
  media?: string;
  /**
   * The island's declared stylesheets (`IslandConfig.styles`, GH issue #1800).
   * The build-time record is the scanned metadata's copy of the declaration;
   * the style-edge plan reads it through `island-style-declarations.ts`, which
   * this same scan writes. It is build metadata: the public `IslandDecl`
   * protocol shape is unchanged and no renderer consumes this list — the
   * generated element's delivery is the emitted asset plus, per root/delivery
   * shape, the DSD marked `<link>`, the document head entry, or the client
   * module-graph import the shell adopts (2026-11-20).
   */
  styles?: string[];
  /**
   * The root family the sidecar declares: `'light'`, or `'shadow'` for the DSD
   * default. Absent when the author pinned none: the compiled program's own
   * root decision stands, and the generated shell applies its `light` default.
   */
  root?: 'light' | 'shadow' | 'closed';
  /**
   * The tag this island's sidecar declares EXPLICITLY (`openElement.tag`), or
   * undefined when it declares none. The generated-element site resolver reads
   * this as its second resolution source: a module the path convention and the
   * package manifests both miss (a page-local component under `app/site-ui/`)
   * is admitted only through an authored tag, so the identity is authored
   * rather than inferred. For an island under `islandsDir` a declared tag must
   * agree with the derived one; the scan refuses a disagreement instead of
   * shipping an element whose descriptor and registration disagree.
   */
  tag?: string;
  /**
   * M11 prerequisite — the compiler-owned generated-host identity resolved by
   * this scan from the source it already read (see
   * `generated-element-host-metadata.ts`). Build-only metadata that rides the
   * existing scanned record; the public `IslandDecl` shape is unchanged and the
   * internal entry descriptor (`buildEntryDescriptor`) is its one consumer so
   * far — it re-attaches the fact to the scanned local island declarations, and
   * no renderer/registration consumer reads it yet. It is produced by the one
   * scan the build and the dev island rescan share, so it cannot go stale
   * without the descriptor.
   */
  generatedElementHost?: GeneratedElementHostIdentity;
  /**
   * Native `delegatesFocus` fact for the island's shadow root. Declared next
   * to `root` because it is only meaningful with `root: 'shadow'`; the static
   * scan refuses `true` with any other root, and the compiler lane re-reads
   * the same field from the authored sidecar (the same seam as `root`).
   */
  delegatesFocus?: boolean;
  /**
   * Associate the generated element host with its surrounding form. The form
   * value is the declared string property named `value`; optional boolean
   * `required`/`disabled` properties map the required/valueMissing and
   * fieldset-disabled behavior. No `formValue` field exists.
   */
  formAssociated?: boolean;
  /**
   * The island element's declared primitive properties, keyed by the typed
   * props member name. Parsed from the same sidecar as the delivery facts; the
   * compiler lane re-reads it and cross-checks it against the props type.
   */
  properties?: Record<string, LocalIslandPropertyConfig>;
  /** Optional one-to-many custom-element capability names. */
  tags?: string[];
  /** Alias accepted by generated artifact producers. */
  tagNames?: string[];
  /** Named constructor exports keyed by delivered tag. */
  exportNames?: Record<string, string>;
  reason?: string;
}

/** Island metadata stored in the build context. */
export type StoredIslandMeta = LocalIslandMeta & Partial<IslandDecl>;
