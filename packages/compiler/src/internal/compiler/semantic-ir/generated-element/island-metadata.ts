/**
 * The island sidecar read: root, focus, styles, form and property facts.
 *
 * Split from `generated-element/site.ts` (Alpha18 L1). The sidecar is the
 * authored `openElement = { ... }` sidecar object (the legacy
 * `defineIslandConfig({...})` call is still readable); this module owns the one
 * walk over it, the structural facts it produces and the fail-closed
 * diagnostics for a shape it does not model. The per-property default graph it
 * validates lives in `island-property-table.ts`.
 */

import ts from 'typescript';
import type { RootMode } from '@openelement/protocol/part-program';
import { isCustomElementTag } from '../../semantic-core/module-analysis.ts';
import { unwrapExpression } from '../../semantic-core/scope-resolution-contract.ts';
import type { IrDiagnostic } from '../types.ts';
import { GENERATED_ELEMENT_DIAGNOSTIC } from './contract.ts';
import type { IslandPropertyDeclaration } from './island-property-table.ts';
import { readIslandPropertyTable } from './island-property-table.ts';
import {
  delegatesFocusDiagnostic,
  diagnosticAt,
  islandPolicyObjectLiteral,
  propertyDiagnostic,
  rootDiagnostic,
  staticPropertyName,
  staticStyleSpecifiers,
  tagDiagnostic,
} from './site-syntax.ts';

/**
 * The result of reading the sidecar's `root` from the authored AST.
 *
 * `absent` covers both "no sidecar in this module" and "a sidecar that pins no
 * root"; the caller distinguishes them with {@link hasIslandPolicyStatement}.
 */
export type IslandRootRead =
  | { readonly kind: 'absent' }
  | { readonly kind: 'root'; readonly root: RootMode }
  | { readonly kind: 'refused'; readonly diagnostic: IrDiagnostic };

/**
 * The platform facts the compiler lane reads from the authored sidecar.
 *
 * `root` is the descriptor root mode (`light | shadow-open`), or undefined
 * when the author pinned none (the shell's own `light` default then owns it).
 * `delegatesFocus` is the native focus-delegation fact; false covers both an
 * absent key and an explicit `false`, which are the same descriptor behavior.
 */
export interface IslandMetadataFacts {
  readonly root: RootMode | undefined;
  /**
   * The sidecar's client-only delivery fact: the build's effective decision —
   * explicit `ssr: false`, or `hydrate: 'only'` (which the router scanner's
   * `resolveIslandSsrDsd` coerces to `ssr: false`). `ssr: true` and an absent
   * key are the same SSR case.
   *
   * A client-only island has no server render at all: the browser creates the
   * root, so its sheets can only arrive as real module-graph imports the shell
   * adopts. This is the ONE fact the emitter's client-style channel is derived
   * from (never a host boolean, never a second sidecar read).
   */
  readonly clientOnly: boolean;
  /** Explicit `hydrate: 'none'` (SSR-only, zero client JS — setup runs once per render). */
  readonly serverOnly: boolean;
  readonly delegatesFocus: boolean;
  readonly scoped?: true;
  /**
   * The sidecar declares a `styles` key (M09-2e / #1803). Presence, not the
   * list: the router's island scan owns the specifier admission. The compiler
   * lane only needs "this host's DSD template will carry the canonical marked
   * link prefix", so it emits the typed styleLinks channel and the claim prefix
   * walk from the SAME authored sidecar it already reads for root/focus/props.
   */
  readonly declaresStyles: boolean;
  /**
   * The sidecar's `styles` entries that are static string literals, in authored
   * order. Validation (a safe relative `.css` specifier, the lane, the root) is
   * the router island scan's admission, which owns the coded refusals; this
   * list is only the fact carrier so a package manifest can publish the same
   * declaration the scan records for a local island.
   */
  readonly styles: readonly string[];
  /** Sidecar `formAssociated: true`; false covers absent/explicit false. */
  readonly formAssociated: boolean;
  /**
   * The parsed `properties` table, or undefined when the sidecar declares no
   * table at all (an empty table is `[]` and is a declaration). Resolution to
   * the typed props member list happens in the admission, which is the layer
   * that can see the root component's parameter.
   */
  readonly properties: readonly IslandPropertyDeclaration[] | undefined;
  /**
   * The custom-element tag the sidecar declares explicitly, or undefined when
   * it declares none.
   *
   * This is the authored identity a module that is neither an island nor a
   * package declaration can carry: the host's site resolver admits a module
   * whose sidecar pins a tag, because no path convention or manifest owns its
   * identity. The descriptor's tag still comes from the host site fact — this
   * field is the input that resolver reads, never a second emitter source, so
   * an emitted element and its registration cannot disagree.
   */
  readonly tag: string | undefined;
}

/**
 * The result of reading the sidecar's platform facts from the authored AST.
 *
 * `absent` means the module has no island policy statement at all; a sidecar
 * that declares no platform key still reads as `read` with the default facts,
 * so the caller can tell "no sidecar" from "sidecar with no facts".
 */
export type IslandMetadataRead =
  | { readonly kind: 'absent' }
  | { readonly kind: 'read'; readonly facts: IslandMetadataFacts }
  | { readonly kind: 'refused'; readonly diagnostic: IrDiagnostic };

/**
 * Read the sidecar's platform facts (`root`, `delegatesFocus`) from the
 * authored AST (D-root-source, 2026-11-13).
 *
 * The router's static scanner is the authority for the sidecar's accepted
 * shape, its accepted key set and its error text; this reader exists because
 * the compiler lane must not carry these facts across the host boundary. It is
 * deliberately narrower than the scanner: it reads the keys it needs, and it
 * refuses — instead of guessing — whenever a value cannot be proven from the
 * literal text (`OEIR_GENERATED_ELEMENT_ROOT_INVALID` /
 * `OEIR_GENERATED_ELEMENT_DELEGATES_FOCUS_INVALID`, source-located).
 *
 * The author-facing vocabulary is the sidecar's `'light' | 'shadow'`; the
 * descriptor's `'shadow'` is the DSD default, which the shell spells
 * `shadow-open`. Closed roots have no author spelling (`D-closed`), so no
 * mapping to `shadow-closed` exists here. `delegatesFocus: true` requires
 * `root: 'shadow'`, exactly as the scanner and the runtime authoring surface
 * enforce it: a light root has no shadow boundary to delegate focus through.
 *
 * `tag` is the sidecar's EXPLICIT custom-element identity. It is read here so
 * the host site resolver can admit a module that is neither an island nor a
 * package declaration (a page-local component under `app/site-ui/`); the
 * descriptor still takes its tag from the host site fact, so this read is the
 * resolver's input, never a second emitter source.
 */
export function readIslandMetadata(sourceFile: ts.SourceFile): IslandMetadataRead {
  const descriptor = islandPolicyObjectLiteral(sourceFile);
  if (descriptor === null) return { kind: 'absent' };
  let seenRoot = false;
  let declaredRoot: 'light' | 'shadow' | 'closed' | null = null;
  let seenSsr = false;
  /**
   * The sidecar's explicit `ssr` boolean, or undefined when it pins none. The
   * CLIENT-ONLY fact below is the same resolution the router scanner applies
   * (`resolveIslandSsrDsd`): explicit `false` OR `hydrate: 'only'`, which
   * forces `ssr` off. Two readers, one phase decision.
   */
  let ssrExplicit: boolean | undefined;
  let hydrateOnly = false;
  let hydrateNone = false;
  let seenDelegatesFocus = false;
  let delegatesFocus = false;
  let delegatesFocusSpan: ts.Node | null = null;
  let scoped = false;
  let declaresStyles = false;
  let styles: readonly string[] = [];
  let seenFormAssociated = false;
  let formAssociated = false;
  let seenProperties = false;
  let properties: readonly IslandPropertyDeclaration[] | undefined;
  let seenTag = false;
  let tag: string | undefined;
  for (const property of descriptor.properties) {
    // A spread, a shorthand, a method or a computed key makes the object's key
    // set unprovable: a platform fact could hide behind it, so nothing is read.
    if (!ts.isPropertyAssignment(property)) {
      return {
        kind: 'refused',
        diagnostic: rootDiagnostic(
          sourceFile,
          property,
          'the openElement sidecar must contain only static key/value pairs; ' +
            `"${property.getText(sourceFile)}" cannot be read statically, so the platform facts ` +
            'cannot be established',
        ),
      };
    }
    const name = staticPropertyName(property.name);
    if (name === null) {
      return {
        kind: 'refused',
        diagnostic: rootDiagnostic(
          sourceFile,
          property.name,
          `the openElement sidecar key "${property.name.getText(sourceFile)}" is not a static ` +
            'property name, so the platform facts cannot be established',
        ),
      };
    }
    if (name === 'scopedElements') scoped = true;
    if (name === 'root') {
      if (seenRoot) {
        return {
          kind: 'refused',
          diagnostic: rootDiagnostic(
            sourceFile,
            property,
            'the openElement sidecar declares root more than once, so the root fact is ambiguous',
          ),
        };
      }
      seenRoot = true;
      // The shape test reads THROUGH the runtime-identity TypeScript wrappers
      // (`(...)`, `as T`, `satisfies T`, `!`, `<T>`) the canonical
      // `unwrapExpression` strips; every diagnostic keeps reporting the
      // AUTHORED node and its authored text, so a refusal still points at what
      // the author wrote.
      const authored = property.initializer;
      const initializer = unwrapExpression(authored);
      if (!ts.isStringLiteral(initializer)) {
        return {
          kind: 'refused',
          diagnostic: rootDiagnostic(
            sourceFile,
            authored,
            'openElement.root must be a static literal, got dynamic value ' +
              `"${authored.getText(sourceFile)}"`,
          ),
        };
      }
      if (
        initializer.text !== 'light' &&
        initializer.text !== 'shadow' &&
        initializer.text !== 'closed'
      ) {
        return {
          kind: 'refused',
          diagnostic: rootDiagnostic(
            sourceFile,
            authored,
            `openElement.root has unsupported value "${initializer.text}"; ` +
              'use "light", "shadow" or "closed"',
          ),
        };
      }
      declaredRoot = initializer.text;
      continue;
    }
    if (name === 'ssr') {
      // The client-only delivery fact (2026-11-20). The router scanner is the
      // author-facing authority for the same literal rule; this reader refuses
      // rather than guessing a phase, because the emitter's module-graph
      // imports (and the shell's client adoption) hang off this one boolean.
      if (seenSsr) {
        return {
          kind: 'refused',
          diagnostic: diagnosticAt(
            sourceFile,
            property,
            GENERATED_ELEMENT_DIAGNOSTIC.SSR_INVALID,
            'the openElement sidecar declares ssr more than once, so the delivery phase is ' +
              'ambiguous',
          ),
        };
      }
      seenSsr = true;
      const authored = property.initializer;
      const initializer = unwrapExpression(authored);
      if (
        initializer.kind !== ts.SyntaxKind.TrueKeyword &&
        initializer.kind !== ts.SyntaxKind.FalseKeyword
      ) {
        return {
          kind: 'refused',
          diagnostic: diagnosticAt(
            sourceFile,
            authored,
            GENERATED_ELEMENT_DIAGNOSTIC.SSR_INVALID,
            'openElement.ssr must be a static literal, got dynamic value ' +
              `"${authored.getText(sourceFile)}"`,
          ),
        };
      }
      ssrExplicit = initializer.kind === ts.SyntaxKind.TrueKeyword;
      continue;
    }
    if (name === 'hydrate') {
      // `hydrate: 'only'` is the OTHER spelling of the client-only phase: the
      // scanner's `resolveIslandSsrDsd` coerces it to `ssr: false, dsd: false`.
      // The reader mirrors that coercion so a client-only island cannot be
      // classified one way by the scan and the other way by the compiler (the
      // drift class that would leave its sheet unemitted and the render
      // unstyled). Other hydrate values carry no phase fact for this lane; the
      // router scan owns their validation.
      const hydrate = unwrapExpression(property.initializer);
      if (ts.isStringLiteral(hydrate)) {
        if (hydrate.text === 'only') hydrateOnly = true;
        else if (hydrate.text === 'none') hydrateNone = true;
      }
      continue;
    }
    if (name === 'styles') {
      // Presence is the compiler fact; the router scan validates the list and
      // owns the coded refusals. The literals are carried so a package manifest
      // can publish the declaration without a second sidecar read. The wrapper
      // unwrap is the caller's because `staticStyleSpecifiers` reports no
      // diagnostic of its own, so what it receives cannot move a span.
      declaresStyles = true;
      styles = staticStyleSpecifiers(unwrapExpression(property.initializer) as ts.Expression);
      continue;
    }
    if (name === 'properties') {
      if (seenProperties) {
        return {
          kind: 'refused',
          diagnostic: propertyDiagnostic(
            sourceFile,
            property,
            'the openElement sidecar declares properties more than once, so the property table is ' +
              'ambiguous',
          ),
        };
      }
      seenProperties = true;
      // The AUTHORED node goes in: `readIslandPropertyTable` unwraps at its own
      // shape inspection so a refusal still reports the node the author wrote.
      const read = readIslandPropertyTable(sourceFile, property.initializer);
      if (read.kind === 'refused') return read;
      properties = read.declarations;
      continue;
    }
    if (name === 'tag') {
      // The authored identity for a module no path convention or manifest
      // owns. Static-literal only, and screened by the ONE tag predicate the
      // module analysis already applies to JSX references: a dynamic or
      // malformed spelling must refuse here rather than become an element the
      // platform rejects at `customElements.define`.
      if (seenTag) {
        return {
          kind: 'refused',
          diagnostic: tagDiagnostic(
            sourceFile,
            property,
            'the openElement sidecar declares tag more than once, so the tag fact is ambiguous',
          ),
        };
      }
      seenTag = true;
      const authored = property.initializer;
      const initializer = unwrapExpression(authored);
      if (!ts.isStringLiteral(initializer)) {
        return {
          kind: 'refused',
          diagnostic: tagDiagnostic(
            sourceFile,
            authored,
            'openElement.tag must be a static literal, got dynamic value ' +
              `"${authored.getText(sourceFile)}"`,
          ),
        };
      }
      if (!isCustomElementTag(initializer.text)) {
        return {
          kind: 'refused',
          diagnostic: tagDiagnostic(
            sourceFile,
            authored,
            `openElement.tag "${initializer.text}" is not a valid custom-element name; ` +
              'use a lowercase hyphenated name such as "open-page-rail"',
          ),
        };
      }
      tag = initializer.text;
      continue;
    }
    if (name === 'formAssociated') {
      if (seenFormAssociated) {
        return {
          kind: 'refused',
          diagnostic: diagnosticAt(
            sourceFile,
            property,
            GENERATED_ELEMENT_DIAGNOSTIC.FORM_ASSOCIATED_INVALID,
            'the openElement sidecar declares formAssociated more than once, so the form fact is ' +
              'ambiguous',
          ),
        };
      }
      seenFormAssociated = true;
      const authored = property.initializer;
      const initializer = unwrapExpression(authored);
      if (
        initializer.kind !== ts.SyntaxKind.TrueKeyword &&
        initializer.kind !== ts.SyntaxKind.FalseKeyword
      ) {
        return {
          kind: 'refused',
          diagnostic: diagnosticAt(
            sourceFile,
            authored,
            GENERATED_ELEMENT_DIAGNOSTIC.FORM_ASSOCIATED_INVALID,
            'openElement.formAssociated must be a static literal, got dynamic value ' +
              `"${authored.getText(sourceFile)}"`,
          ),
        };
      }
      formAssociated = initializer.kind === ts.SyntaxKind.TrueKeyword;
      continue;
    }
    if (name !== 'delegatesFocus') continue;
    if (seenDelegatesFocus) {
      return {
        kind: 'refused',
        diagnostic: delegatesFocusDiagnostic(
          sourceFile,
          property,
          'the openElement sidecar declares delegatesFocus more than once, so the focus fact is ' +
            'ambiguous',
        ),
      };
    }
    seenDelegatesFocus = true;
    delegatesFocusSpan = property;
    const authored = property.initializer;
    const initializer = unwrapExpression(authored);
    if (
      initializer.kind !== ts.SyntaxKind.TrueKeyword &&
      initializer.kind !== ts.SyntaxKind.FalseKeyword
    ) {
      return {
        kind: 'refused',
        diagnostic: delegatesFocusDiagnostic(
          sourceFile,
          authored,
          'openElement.delegatesFocus must be a static literal, got dynamic value ' +
            `"${authored.getText(sourceFile)}"`,
        ),
      };
    }
    delegatesFocus = initializer.kind === ts.SyntaxKind.TrueKeyword;
  }
  // Three root families map one-to-one onto the descriptor's three modes (F16).
  // Before `closed` was spellable here, every non-light root collapsed to
  // `shadow-open`, so a component that wanted an encapsulated root could only be
  // written as a class — the asymmetry the shell never had.
  const root: RootMode | undefined =
    declaredRoot === null
      ? undefined
      : declaredRoot === 'light'
        ? 'light'
        : declaredRoot === 'closed'
          ? 'shadow-closed'
          : 'shadow-open';
  if (delegatesFocus && root !== 'shadow-open') {
    return {
      kind: 'refused',
      diagnostic: diagnosticAt(
        sourceFile,
        delegatesFocusSpan ?? descriptor,
        GENERATED_ELEMENT_DIAGNOSTIC.DELEGATES_FOCUS_WITHOUT_SHADOW,
        'openElement.delegatesFocus requires root: "shadow" — a light root has no shadow ' +
          'boundary to delegate focus through',
      ),
    };
  }
  return {
    kind: 'read',
    facts: {
      tag,
      root,
      // The build's effective client-only phase: explicit `ssr: false`, or the
      // `hydrate: 'only'` coercion the router scanner applies. `ssr: true` and
      // an absent key stay the SSR case.
      clientOnly: ssrExplicit === false || hydrateOnly,
      serverOnly: hydrateNone,
      delegatesFocus,
      ...(scoped ? { scoped: true } : {}),
      formAssociated,
      declaresStyles,
      styles,
      properties,
    },
  };
}

/**
 * The one-fact view of {@link readIslandMetadata} kept for the root-only
 * callers and the drift guard's root half. It adds no parsing of its own: the
 * `absent`/`root`/`refused` union is a projection of the platform read.
 */
export function readIslandRoot(sourceFile: ts.SourceFile): IslandRootRead {
  const read = readIslandMetadata(sourceFile);
  if (read.kind === 'absent') return { kind: 'absent' };
  if (read.kind === 'refused') return read;
  return read.facts.root === undefined
    ? { kind: 'absent' }
    : { kind: 'root', root: read.facts.root };
}
