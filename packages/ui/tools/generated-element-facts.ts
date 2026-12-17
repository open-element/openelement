/** Reuse compiler admission, lowered JSX and emitted export identities.
 * The host supplies package policy and projects events from the same parse.
 */
import ts from 'typescript';
import type {
  OpenElementAttribute,
  OpenElementCssPart,
  OpenElementSlot,
} from '@openelement/element';
import {
  inspectElement,
  type GeneratedElementRefusal,
} from '../../compiler/tools/inspect-element.ts';
export type { GeneratedElementRefusal };

/** The package subpath prefix the UI manifest declarations use. */
const UI_PACKAGE_PREFIX = '@openelement/ui/';

/**
 * One authored module plus the host-supplied site fact (the same fact the
 * generated-element lane receives; the compiler never derives the tag).
 */
export interface GeneratedElementInput {
  /** Package-relative file name, e.g. `open-fn-card.tsx`. */
  readonly file: string;
  readonly source: string;
  /** The host site fact, mirroring `GeneratedElementSite.tag`. */
  readonly tag: string;
}

/**
 * The emitted-element facts the UI manifest can state truthfully.
 *
 * `className`/`exportName` are the emitted module's own named export (the
 * native class the lane produced), never the author function's name. `events`
 * is intentionally absent (see the module comment); policy is absent (the
 * caller owns delivery policy, and phase 1 adds none for fixtures).
 */
export interface GeneratedElementFacts {
  readonly tag: string;
  /** The emitted class's named export (`<Component>Element`). */
  readonly className: string;
  /** The same emitted export selector, written into `openElement.export`. */
  readonly exportName: string;
  /** `@openelement/ui/<file without .tsx>`. */
  readonly module: string;
  /** The host root the lane compiled this component with. */
  readonly root: 'light' | 'shadow';
  /** The authored `.css` specifiers (validated by the consuming build). */
  readonly styles: readonly string[];
  /**
   * The compiler-emitted SSR host producer's export name, or `undefined` for a
   * light-root declaration (whose SSR is the shell-attached `__ssr` static) or a
   * leaf that emitted no producer. Read from the compiler's own
   * `ssrHostExport` return value — never re-derived from the emitted text.
   */
  readonly ssrHostExport: string | undefined;
  /** Authored JSDoc summary paragraph; `''` when the module has none. */
  readonly description: string;
  readonly propertyOnly: readonly { name: string; type: string; default: string }[];
  readonly attributes: readonly OpenElementAttribute[];
  readonly slots: readonly OpenElementSlot[];
  readonly cssParts: readonly OpenElementCssPart[];
}

/**
 * The projection result. `declined` is a structural opt-out (not a component
 * module for this lane: no default export, a class/re-export/expression
 * default); `refused` is a module the lane owns and must not project.
 */
export type GeneratedElementRead =
  | {
      readonly kind: 'admitted';
      readonly facts: GeneratedElementFacts;
      /**
       * The compiler-parsed source file the facts were projected from (S2-07).
       * The generator's authored-event recognizer reads the SAME parse instead
       * of parsing the module through a second TypeScript entry point.
       */
      readonly sourceFile: ts.SourceFile;
    }
  | { readonly kind: 'declined' }
  | { readonly kind: 'refused'; readonly diagnostics: readonly GeneratedElementRefusal[] };

/** Read the emitted constructor identity from the emitted module's export table. */
function readEmittedIdentity(
  emitted: { code: string },
  file: string,
): { readonly className: string } | { readonly diagnostics: readonly GeneratedElementRefusal[] } {
  // The appended tail is plain JavaScript (JSX is already lowered); parsing it
  // as JS with the compiler's own TypeScript dependency is the artifact read,
  // not a second parser and not a text pattern. The identity is whatever the
  // emitter actually exported, so no naming rule is duplicated here.
  const emittedFile = ts.createSourceFile(
    `${file}.emitted.js`,
    emitted.code,
    ts.ScriptTarget.ES2022,
    true,
    ts.ScriptKind.JS,
  );
  let defaultBinding: string | null = null;
  const exportedNames = new Map<string, string>();
  for (const statement of emittedFile.statements) {
    if (ts.isExportAssignment(statement) && ts.isIdentifier(statement.expression)) {
      defaultBinding = statement.expression.text;
      continue;
    }
    if (
      ts.isExportDeclaration(statement) &&
      statement.exportClause !== undefined &&
      ts.isNamedExports(statement.exportClause)
    ) {
      for (const element of statement.exportClause.elements) {
        exportedNames.set((element.propertyName ?? element.name).text, element.name.text);
      }
    }
  }
  const alias = defaultBinding === null ? undefined : exportedNames.get(defaultBinding);
  if (alias === undefined || alias === '') {
    // The lane returned a module without the emitted-class export. That is an
    // emitter invariant, never author input; fail closed instead of forwarding
    // a declaration that names nothing.
    return {
      diagnostics: [
        {
          code: 'UI_MANIFEST_EMITTED_IDENTITY_MISSING',
          message:
            `the generated-element lane returned a module for '${file}' without a named export of ` +
            'its default-exported class; the manifest cannot name the emitted constructor',
          file,
          line: 1,
          column: 1,
        },
      ],
    };
  }
  return { className: alias };
}

/** The first JSDoc summary paragraph of the default-exported component. */
function readAuthoredSummary(sourceFile: ts.SourceFile, node: ts.Node): string {
  const doc = ts
    .getJSDocCommentsAndTags(node)
    .find((comment): comment is ts.JSDoc => ts.isJSDoc(comment));
  if (doc === undefined) return '';
  const body = doc
    .getText(sourceFile)
    .replace(/^\/\*\*/, '')
    .replace(/\*\/\s*$/, '');
  const paragraph: string[] = [];
  for (const rawLine of body.split('\n')) {
    const line = rawLine.replace(/^\s*\*\s?/, '').trim();
    if (line === '') {
      // A blank line ends the summary paragraph; a tag block also does.
      if (paragraph.length > 0) break;
      continue;
    }
    if (line.startsWith('@')) break;
    paragraph.push(line);
  }
  return paragraph.join(' ').trim();
}

/** The author-facing message for a refusal list (used by the generator's throw). */
export function formatGeneratedElementRefusals(
  refusals: readonly GeneratedElementRefusal[],
): string {
  return refusals
    .map((item) => `  ${item.file}:${item.line}:${item.column} ${item.code}: ${item.message}`)
    .join('\n');
}

/**
 * Project one authored function module plus its host site fact into
 * emitted-element facts, or decline/refuse it.
 *
 * Sequence: one compiler parse (syntax + default export + admission + JSDoc),
 * the function frontend (JSX model), then the real lane entry (authoritative
 * admission + emit). A module is only projected when the lane actually emitted
 * it; the class name is read from that emitted artifact.
 */
export function readGeneratedElementFacts(input: GeneratedElementInput): GeneratedElementRead {
  const admission = inspectElement(input);
  if (admission.kind !== 'admitted') return admission;
  const identity = readEmittedIdentity(admission, input.file);
  if ('diagnostics' in identity) return { kind: 'refused', diagnostics: identity.diagnostics };

  const propertyOnly = [];
  const attributes: OpenElementAttribute[] = [];
  for (const property of admission.properties) {
    if (property.attribute === null) {
      propertyOnly.push({
        name: property.name,
        type: property.type,
        default: String(property.default ?? ''),
      });
      continue;
    }
    const attribute: OpenElementAttribute = {
      name: property.attribute,
      type: property.type,
      // The shell's effective default: the authored sidecar default, or the
      // type's zero value when the sidecar declares none.
      default: String(property.default ?? ''),
      ...(property.reflect ? { reflects: true } : {}),
      ...(property.name === property.attribute ? {} : { fieldName: property.name }),
    };
    attributes.push(attribute);
  }

  // A `styles` key whose entries are not static string literals cannot be
  // published: the manifest is the only carrier a consuming build reads, and an
  // empty list would silently drop the authored sheets.
  if (admission.declaresStyles && admission.styles.length === 0) {
    return {
      kind: 'refused',
      diagnostics: [
        {
          code: 'UI_MANIFEST_STYLES_INVALID',
          message:
            `'${input.file}' declares openElement.styles but no static string specifier could be ` +
            'read from it; a published declaration must name its stylesheets as string literals',
          file: input.file,
          line: 1,
          column: 1,
        },
      ],
    };
  }

  return {
    kind: 'admitted',
    sourceFile: admission.sourceFile,
    facts: {
      tag: input.tag,
      className: identity.className,
      exportName: identity.className,
      module: `${UI_PACKAGE_PREFIX}${input.file.replace(/\.tsx$/, '')}`,
      root: admission.root === 'shadow-open' ? 'shadow' : 'light',
      styles: admission.styles,
      ssrHostExport: admission.ssrHostExport ?? undefined,
      description: readAuthoredSummary(admission.sourceFile, admission.declaration),
      propertyOnly,
      attributes,
      slots: admission.slots.map((name) => ({ name })),
      cssParts: admission.cssParts.map((name) => ({ name })),
    },
  };
}
