/**
 * Public page meaning types: the structured `<head>` contract a page declares
 * through its `head` export (or an adapter receives through `transformHead`).
 *
 * Page authoring is direct: a route module default-exports the page function
 * and declares `head`, `render`, `loader`, `action`, `actions`, `staticPaths`
 * and `middleware` as named exports. The internal descriptor that carries
 * these values to the generated entry lives in `./internal/page.ts` and is not
 * part of the public authoring surface.
 */

/**
 * A JSON value: the complete set of shapes the structured-data channel
 * admits (JSON primitives, arrays and plain objects, all readonly).
 * Functions, `undefined`, bigint, symbols, class instances, Date, Map and
 * Set are rejected by the runtime normalizer and by this type, so an
 * author cannot write a document the serializer would refuse.
 */
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

/**
 * One structured-data document — a JSON-LD node such as a schema.org
 * BlogPosting or WebSite. Its values are JSON data (string, finite number,
 * boolean, null, array, plain object) and nothing else: the serializer emits
 * the document as data, so an HTML string is not a document here.
 */
export type StructuredDataEntry = { readonly [key: string]: JsonValue };

/**
 * Page `<head>` meaning declared by a route module's `head` export or page
 * descriptor (decision 0143; canonical/alternates in #1326; structured data via
 * the typed JSON-LD channel). Either a static object or — via the internal head
 * resolver — resolved per render from the request-scoped context by
 * resolvePageDocument (@openelement/router/document) before the serializer
 * runs.
 */
export interface PageHead {
  /** BCP 47 document language for a page without configured i18n. */
  lang?: string;
  title?: string;
  description?: string;
  meta?: readonly Record<string, string | number | boolean>[];
  /**
   * Canonical URL of this page (#1326), resolved into
   * <link rel="canonical"> by the shared Document seam.
   */
  canonical?: string;
  /**
   * Locale alternates of this page (#1326), resolved into
   * <link rel="alternate" hreflang="..."> entries in author order.
   */
  alternates?: readonly { href: string; hreflang?: string }[];
  /**
   * Structured data (JSON-LD) for this page, resolved into one
   * `<script type="application/ld+json">` element per document in <head>.
   *
   * This is a DATA channel, not a markup channel: entries must be JSON data,
   * and resolvePageDocument fails closed on anything JSON cannot represent
   * (functions, undefined, non-finite numbers, non-plain objects, cycles).
   * It is deliberately NOT reachable through `dangerouslyHeadFragments`, which
   * keeps rejecting every `<script>` tag — including a well-formed ld+json
   * string — so structured data can never smuggle raw markup into <head>.
   */
  structuredData?: readonly Record<string, unknown>[];
  dangerouslyHeadFragments?: string[];
}
