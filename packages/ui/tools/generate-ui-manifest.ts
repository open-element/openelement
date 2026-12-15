/**
 * Build-time generator for the @openelement/ui package manifest.
 *
 * Scans `src/open-*.tsx`, parses component metadata, and writes a
 * static JSON file to `src/generated-manifest.json`. Consumers read the manifest
 * without scanning component source files at runtime.
 *
 * Usage:
 *   node tools/generate-ui-manifest.ts
 *     -> (re)write the manifest.
 *   node tools/generate-ui-manifest.ts --check
 *     -> regenerate in memory and fail (exit 1) when the tracked manifest is
 *        missing or stale. Wired into `gate:release` as ui-manifest:check.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, resolve, sep } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import type {
  OpenElementAttribute,
  OpenElementCssPart,
  OpenElementDeclaration,
  OpenElementEvent,
  OpenElementPackageManifest,
  OpenElementSlot,
} from '@openelement/element';
import ts from 'typescript';
import { formatJson } from '@openelement/element/build-utils';
import { parseTypeScript } from '../../../tools/lib/typescript-ast.ts';
import {
  formatGeneratedElementRefusals,
  readGeneratedElementFacts,
  type GeneratedElementFacts,
} from './generated-element-facts.ts';

const UI_SRC_DIR = new URL('../src/', import.meta.url);
const UI_PACKAGE_JSON = new URL('../package.json', import.meta.url);
const OUT_FILE = new URL('../src/generated-manifest.json', import.meta.url);

const pkg = JSON.parse(readFileSync(UI_PACKAGE_JSON, 'utf8')) as {
  version: string;
  exports?: Record<string, unknown>;
};
const pkgVersion = pkg.version;

/**
 * The host site fact for one function-component module: the tag the island
 * pipeline will register. The compiler lane never derives a tag, and neither
 * does this tool — the resolver is the caller's host fact, exactly as
 * `GeneratedElementSite.tag` is for the compiler.
 */
export type GeneratedElementTagResolver = (file: string) => string | null;

/**
 * The live tag source for the shipped `src/` scan: the package's own `exports`
 * map. A published subpath `./open-<name>` whose target is
 * `./src/open-<name>.tsx` is the identity consumers import, and the same string
 * `buildClassDeclaration` already derives as `openElement.module`. A module
 * outside that contract gets no site fact and keeps the fail-loud skip.
 */
export function publishedGeneratedElementSites(): ReadonlyMap<string, string> {
  const sites = new Map<string, string>();
  for (const [subpath, target] of Object.entries(pkg.exports ?? {})) {
    if (typeof target !== 'string' || !subpath.startsWith('./open-')) continue;
    const tag = subpath.slice(2);
    if (target !== `./src/${tag}.tsx`) continue;
    sites.set(`${tag}.tsx`, tag);
  }
  return sites;
}

/**
 * One component's delivery policy, keyed by the PUBLISHED TAG.
 *
 * The tag is the public identity that survives the class->function migration,
 * so one row covers a component on either lane and a migration never needs a
 * second registry or a policy rename. Stability is deliberately NOT part of
 * this row: it is authored once in the component's own `@status` tag (S2-01).
 */
export interface ComponentPolicy {
  readonly layer: 'dsd-static' | 'dsd-interactive';
  // Hand-aligned with HYDRATION_STRATEGIES in
  // packages/protocol/src/framework.ts (source of truth);
  // tools cannot import element runtime code.
  readonly hydrate: 'load' | 'idle' | 'visible' | 'only';
  readonly ssr: boolean;
  readonly dsd: boolean;
}

/**
 * One component's stability row (owner ruling C1, #1468). The status is NOT a
 * field of {@link ComponentPolicy}: it is authored once in the component
 * module's own doc comment as an exact `@status stable` or
 * `@status experimental` line and DERIVED here (S2-01). The policy table used
 * to restate it, which is how the published manifest came to say `stable` for
 * components whose JSDoc said `Experimental`; one authored declaration removes
 * the second truth.
 */
export type ComponentStatus = 'stable' | 'experimental';

/**
 * Fail-loud registry: every published @openelement/ui component tag must have
 * an explicit policy here. An unlisted tag means a new component shipped
 * without a layering, hydrate or SSR/DSD decision — throw instead of silently
 * defaulting. (Stability is not in this table; it comes from the authored
 * `@status` tag — S2-01.)
 */
const POLICY_BY_TAG: Readonly<Record<string, ComponentPolicy>> = {
  'open-button': {
    layer: 'dsd-interactive',
    hydrate: 'load',
    ssr: true,
    dsd: true,
  },
  'open-input': {
    layer: 'dsd-interactive',
    hydrate: 'load',
    ssr: true,
    dsd: true,
  },
  'open-theme-toggle': {
    layer: 'dsd-interactive',
    hydrate: 'load',
    ssr: true,
    dsd: true,
  },
  'open-code-block': {
    layer: 'dsd-static',
    hydrate: 'idle',
    ssr: true,
    dsd: true,
  },
  'open-dialog': {
    layer: 'dsd-interactive',
    hydrate: 'idle',
    ssr: true,
    dsd: true,
  },
  'open-dropdown': {
    layer: 'dsd-interactive',
    hydrate: 'load',
    ssr: true,
    dsd: true,
  },
};

/** The ONE policy lookup, shared by both component lanes. */
export function componentPolicy(tag: string): ComponentPolicy {
  const policy = POLICY_BY_TAG[tag];
  if (policy === undefined) {
    throw new Error(
      `No layer/hydrate/ssr/dsd policy for component '${tag}': ` +
        'add it to POLICY_BY_TAG in tools/generate-ui-manifest.ts',
    );
  }
  return policy;
}

/**
 * Read the component's authored stability row from its module doc comment.
 *
 * `@status stable` / `@status experimental` is the ONE declaration the
 * published manifest status derives from (S2-01). The tag value must be the
 * exact token: trailing whitespace (or a same-line comment close) is allowed,
 * but a near-miss such as `@status stable|experimental` or `@status stable-ish`
 * is malformed and derives nothing — the shipped scan then fails closed
 * instead of reading the first alternative as a silent `stable`. Returns
 * undefined when the module carries no tag; fixture roots without a package
 * policy stay tagless.
 */
export function parseStatus(source: string): ComponentStatus | undefined {
  const match = /^[ \t]*(?:\/\*+[ \t]*)?\*?[ \t]*@status[ \t]+(.+?)[ \t]*(?:\*\/)?[ \t]*$/m.exec(
    source,
  );
  const value = match?.[1]?.trim();
  return value === 'stable' || value === 'experimental' ? value : undefined;
}

interface ClassComponentMeta {
  readonly origin: 'class';
  file: string;
  tagName: string;
  className: string;
  description: string;
  attributes: OpenElementAttribute[];
  events: OpenElementEvent[];
  slots: OpenElementSlot[];
  cssParts: OpenElementCssPart[];
  readonly policy: ComponentPolicy;
  /** The authored `@status` row the published manifest status derives from. */
  readonly status: ComponentStatus;
}

/**
 * A function-component module the compiler lane emitted. The facts are the
 * emitted element's own (see `generated-element-facts.ts`); the policy row,
 * when the host supplies one, is UI package policy, not a compiler fact.
 */
interface GeneratedComponentMeta {
  readonly origin: 'generated-element';
  readonly file: string;
  readonly facts: GeneratedElementFacts;
  readonly events: OpenElementEvent[];
  readonly policy?: ComponentPolicy;
  /** The authored `@status` row; required when a package policy is supplied. */
  readonly status?: ComponentStatus;
}

type ComponentMeta = ClassComponentMeta | GeneratedComponentMeta;

const COMPONENT_ORDER = [
  'open-button',
  'open-input',
  'open-theme-toggle',
  'open-code-block',
  'open-dialog',
  'open-dropdown',
];

function inferAttributeType(name: string): string {
  if (name === 'disabled' || name === 'open' || name === 'required') {
    return 'boolean';
  }
  return 'string';
}

function parseObservedAttributes(
  text: string,
  parsed?: ts.SourceFile,
): { name: string; type: string }[] {
  // v0.44: compiled components declare attribute-backed properties with
  // @property(...) decorators; the observed set is the compiled property list.
  // S2-07: the caller's shared parse is reused; `text` is only the fallback for
  // the standalone recognizer seam.
  const source = parsed ?? parseTypeScript(text, 'component.tsx');
  const out: { name: string; type: string }[] = [];
  const kebab = (value: string): string => value.replace(/([A-Z])/g, '-$1').toLowerCase();
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyDeclaration(node) && ts.isIdentifier(node.name)) {
      const decorators = ts.getDecorators(node) ?? [];
      for (const decorator of decorators) {
        const call = decorator.expression;
        if (!ts.isCallExpression(call) || call.expression.getText(source) !== 'property') continue;
        const options = call.arguments[0];
        if (!options || !ts.isObjectLiteralExpression(options)) continue;
        let attribute: string | null | undefined;
        let type = 'string';
        for (const entry of options.properties) {
          if (!ts.isPropertyAssignment(entry)) continue;
          const key = entry.name.getText(source);
          if (key === 'attribute') {
            if (entry.initializer.kind === ts.SyntaxKind.FalseKeyword) attribute = null;
            else if (ts.isStringLiteral(entry.initializer)) {
              attribute = kebab(entry.initializer.text);
            }
          }
          if (key === 'type') {
            const typeName = entry.initializer.getText(source);
            if (typeName === 'Boolean') type = 'boolean';
            else if (typeName === 'Number') type = 'number';
            else if (typeName === 'Array') type = 'array';
            else if (typeName === 'Object') type = 'object';
          }
        }
        if (attribute === null) continue;
        const attrName = attribute ?? kebab(node.name.text);
        const initializer = node.initializer?.getText(source) ?? '';
        const inferred =
          type !== 'string'
            ? type
            : initializer === 'true' || initializer === 'false'
              ? 'boolean'
              : inferAttributeType(attrName);
        out.push({ name: attrName, type: inferred });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

function parseTagName(text: string): string {
  // v0.44: the compiled program owns the tag — read the @element decorator.
  const match = text.match(/@element\(\s*['"]([^'"]+)['"]/);
  if (!match) throw new Error('Could not find @element(...) decorator');
  return match[1];
}

function parseClassName(text: string, file: string): string {
  const match = text.match(/export\s+(?:default\s+)?class\s+(\w+)\s+extends\s+OpenElement/);
  if (!match) throw new Error(`Could not find exported class in ${file}`);
  return match[1];
}

export function parseCssParts(text: string): OpenElementCssPart[] {
  const parts: OpenElementCssPart[] = [];
  const seen = new Set<string>();
  const add = (name: string, description: string): void => {
    if (seen.has(name)) return;
    seen.add(name);
    parts.push({ name, description });
  };
  for (const m of text.matchAll(/\*\s*@csspart\s+(\S+)\s*-+(.*)/g)) {
    add(m[1].trim(), m[2].trim());
  }
  // Also scan JSX `part='...'` literals so parts without @csspart doc
  // comments (e.g. open-badge, open-callout) are not silently dropped.
  for (const m of text.matchAll(/\bpart=['"]([^'"]+)['"]/g)) {
    for (const name of m[1].trim().split(/\s+/)) {
      if (name) add(name, `The '${name}' part`);
    }
  }
  return parts;
}

export function parseSlots(text: string): OpenElementSlot[] {
  const slots: OpenElementSlot[] = [];
  const seen = new Set<string>();
  const add = (name: string, description: string): void => {
    if (seen.has(name)) return;
    seen.add(name);
    slots.push({ name, description });
  };
  for (const m of text.matchAll(/\*\s*@slot\s+(\S*)\s*-+(.*)/g)) {
    add(m[1].trim(), m[2].trim());
  }
  // Also scan JSX `<slot name='...'>` literals so named slots without @slot
  // doc comments (e.g. open-card header/footer, open-dialog trigger/footer)
  // are not silently dropped.
  for (const m of text.matchAll(/<slot\s+name=['"]([^'"]+)['"]/g)) {
    add(m[1].trim(), `The '${m[1].trim()}' slot`);
  }
  // Default slot: a <slot> tag without a name attribute. (A named slot such
  // as `<slot name='tab'>` must not imply a default slot.)
  if (/<slot(?![^>]*\bname\s*=)[^>]*>/.test(text)) {
    if (!seen.has('')) {
      slots.unshift({ name: '', description: 'Default slot' });
    }
  }
  return slots;
}

/**
 * Read the events a source file DISPATCHES.
 *
 * Recognition is the inline `…dispatchEvent(new CustomEvent('name', { detail }))`
 * shape: a constructed event that is never dispatched is not an event the
 * component fires, so a helper that merely builds a `CustomEvent` must not
 * become a declaration. The detail type is inferred from the literal options.
 * A dispatch through a variable is outside the recognized shape, and it is a
 * source-side heuristic, not a runtime claim.
 *
 * This is the per-file recognizer; the manifest reads a component's LOCAL
 * MODULE CLOSURE with {@link parseEventsAcrossModuleClosure} so a dispatch the
 * generated lane forces into a plain helper module is still the component's
 * event (S2-02).
 */
export function parseEvents(text: string, parsed?: ts.SourceFile): OpenElementEvent[] {
  const events: OpenElementEvent[] = [];
  const seen = new Set<string>();
  // S2-07: a caller that already parsed the module (the generator's component
  // scan, or the facts projection's compiler parse) hands the SAME SourceFile
  // in; the standalone recognizer seam still parses `text` itself.
  const source = parsed ?? parseTypeScript(text, 'component.tsx');
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'dispatchEvent'
    ) {
      const [eventNode] = node.arguments;
      if (eventNode !== undefined && ts.isNewExpression(eventNode)) {
        // A generated component authors the constructor through the global
        // namespace (`new globalThis.CustomEvent(...)`) because the function
        // lane's value allowlist has no bare DOM globals; the class lane writes
        // `new CustomEvent(...)`. Both spell the same declaration.
        const callee = eventNode.expression;
        const isCustomEvent =
          (ts.isIdentifier(callee) && callee.text === 'CustomEvent') ||
          (ts.isPropertyAccessExpression(callee) &&
            callee.name.text === 'CustomEvent' &&
            ts.isIdentifier(callee.expression) &&
            callee.expression.text === 'globalThis');
        if (!isCustomEvent) {
          ts.forEachChild(node, visit);
          return;
        }
        const [nameNode, optionsNode] = eventNode.arguments ?? [];
        if (nameNode && ts.isStringLiteralLike(nameNode) && !seen.has(nameNode.text)) {
          const name = nameNode.text;
          seen.add(name);
          let detailType: string | undefined;
          if (optionsNode && ts.isObjectLiteralExpression(optionsNode)) {
            const detail = optionsNode.properties.find(
              (property) =>
                ts.isPropertyAssignment(property) && property.name.getText(source) === 'detail',
            );
            if (detail && ts.isPropertyAssignment(detail)) {
              detailType = inferExpressionType(detail.initializer, source);
            }
          }
          events.push({
            name,
            type: detailType ? `CustomEvent<${detailType}>` : 'CustomEvent',
            description: `Fired on ${name}`,
          });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return events;
}

/** Static relative import specifiers, in source order. Bare/package specifiers are not followed. */
function localModuleSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
  const pattern = /\bfrom\s+['"](\.[^'"]+)['"]|\bimport\s+['"](\.[^'"]+)['"]/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source)) !== null) {
    const specifier = match[1] ?? match[2];
    if (specifier !== undefined && !specifiers.includes(specifier)) specifiers.push(specifier);
  }
  return specifiers;
}

/** Resolve one relative specifier to a source file inside `rootPath`, or null. */
function resolveLocalModule(fromPath: string, specifier: string, rootPath: string): string | null {
  const base = resolve(dirname(fromPath), specifier);
  // Containment is a PATH-BOUNDARY check, not a plain string prefix: a
  // `src-evil/helper.ts` sibling must not read as "inside src/" (S2-02).
  const rootPrefix = rootPath.endsWith(sep) ? rootPath : `${rootPath}${sep}`;
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`]) {
    if (candidate !== rootPath && !candidate.startsWith(rootPrefix)) continue;
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/** A top-level component module: the closure boundary for any OTHER component. */
function isComponentModule(path: string): boolean {
  return /^open-.*\.tsx$/u.test(basename(path));
}

/**
 * Read the events a component DISPATCHES across its local module closure.
 *
 * The generated-element lane forbids module-level runtime statements in the
 * component module (OEC9008), so dispatch choreography that a helper owns (the
 * dialog's shared close paths, the dropdown's focus return) lives in a plain
 * module the component imports. The manifest's event table is derived from the
 * authored dispatch sites themselves, following relative imports, so the
 * component does NOT have to repeat a dispatch the helper owns just to be
 * recognized (S2-02). Every event name is merged once, entry module first.
 *
 * The closure is the entry component plus its NON-component local helper
 * modules. Another `open-*.tsx` module is a nested COMPONENT: it is a boundary
 * and is never followed, so its events stay attributed to that component
 * instead of leaking into the importer's table. Only files inside `rootPath`
 * are followed, so the table stays a fact of this component tree; an
 * unreadable local module, a nested component and a file outside the root
 * simply contribute no events.
 */
export function parseEventsAcrossModuleClosure(
  entryPath: string,
  source: string,
  rootPath: string,
  entrySourceFile?: ts.SourceFile,
): OpenElementEvent[] {
  const events: OpenElementEvent[] = [];
  const seenEvents = new Set<string>();
  const seenFiles = new Set<string>();
  const visit = (path: string, text: string, parsed?: ts.SourceFile): void => {
    const normalized = resolve(path);
    if (seenFiles.has(normalized)) return;
    seenFiles.add(normalized);
    for (const event of parseEvents(text, parsed)) {
      if (seenEvents.has(event.name)) continue;
      seenEvents.add(event.name);
      events.push(event);
    }
    for (const specifier of localModuleSpecifiers(text)) {
      const resolved = resolveLocalModule(normalized, specifier, rootPath);
      if (resolved === null) continue;
      // A nested component is not a helper module: following it would attribute
      // the child's events to the importer (S2-02). The ENTRY component is
      // visited directly, never through an import edge.
      if (isComponentModule(resolved)) continue;
      let next: string;
      try {
        next = readFileSync(resolved, 'utf8');
      } catch {
        continue;
      }
      visit(resolved, next);
    }
  };
  visit(entryPath, source, entrySourceFile);
  return events;
}

function inferExpressionType(node: ts.Expression, source: ts.SourceFile): string {
  if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) return 'string';
  if (ts.isNumericLiteral(node)) return 'number';
  if (node.kind === ts.SyntaxKind.TrueKeyword || node.kind === ts.SyntaxKind.FalseKeyword) {
    return 'boolean';
  }
  if (ts.isArrayLiteralExpression(node)) return 'unknown[]';
  if (ts.isObjectLiteralExpression(node)) {
    const fields = node.properties.flatMap((property) => {
      if (ts.isPropertyAssignment(property)) {
        return [
          `${property.name.getText(source)}: ${inferExpressionType(property.initializer, source)}`,
        ];
      }
      if (ts.isShorthandPropertyAssignment(property)) return [`${property.name.text}: unknown`];
      return [];
    });
    return `{ ${fields.join('; ')} }`;
  }
  return 'unknown';
}

function parseDescription(text: string): string {
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.startsWith('* @openelement/ui')) {
      // Collect the first prose paragraph, joining wrapped lines: component
      // docstrings wrap at ~80 cols, so the first *line* is usually a
      // sentence fragment (open-input/open-theme-toggle/open-button).
      const paragraph: string[] = [];
      for (let j = i + 1; j < lines.length; j++) {
        const next = lines[j].replace(/^\s*\*\s?/, '').trim();
        if (!next) {
          if (paragraph.length) break;
          continue;
        }
        // Stop at the tag block (@csspart/@slot/...) or the comment end
        // without finding prose.
        if (next.startsWith('@') || next.startsWith('/')) break;
        paragraph.push(next);
      }
      const joined = paragraph.join(' ');
      // First *sentence*, not first line.
      const sentence = joined.match(/^(.+?[.!?])(\s|$)/);
      return sentence ? sentence[1] : joined;
    }
  }
  return '';
}

function buildMeta(file: string, source: string): ClassComponentMeta {
  // S2-07: the class branch parses its module once and both AST readers
  // (observed attributes, dispatched events) read that parse.
  const sourceFile = parseTypeScript(source, 'component.tsx');
  const tagName = parseTagName(source);
  const policy = componentPolicy(tagName);
  const status = parseStatus(source);
  if (status === undefined) {
    throw new Error(
      `open-*.tsx ${file} must declare its authored stability row: add exactly ` +
        '`@status stable` or `@status experimental` on its own doc-comment line (S2-01).',
    );
  }
  const className = parseClassName(source, file);
  const observed = parseObservedAttributes(source, sourceFile);
  const attributes: OpenElementAttribute[] = observed.map(({ name, type }) => ({
    name,
    type,
    description: `${name} attribute`,
  }));

  for (const attr of attributes) {
    if (attr.type === 'boolean') {
      attr.default = 'false';
    }
  }

  return {
    origin: 'class',
    file,
    tagName,
    className,
    description: parseDescription(source),
    attributes,
    events: parseEvents(source, sourceFile),
    slots: parseSlots(source),
    cssParts: parseCssParts(source),
    policy,
    status,
  };
}

/**
 * Read the component declarations under `rootDir`.
 *
 * Dispatch is structural: a class-authored module keeps the existing class
 * branch untouched; a module the generated-element lane owns needs the two host
 * facts (the site tag and, for the shipped scan, the policy row) and is
 * projected only when the compiler lane actually emitted it. A module that passes the `open-*.tsx` naming convention
 * but reaches neither branch is NOT filtered out — it would disappear from the
 * manifest, from custom-elements.json, from the packed tarball and from the API
 * reference while `ui-manifest:check`, `ui-cem:check` and `gate:packed` all
 * stay green, because all three compare against a file this loop never wrote.
 * That is a silent capability loss, so the skip below refuses instead of
 * filtering: it names the files.
 */
export interface ComponentScanHost {
  /** The host site fact for function-component modules. */
  readonly site?: GeneratedElementTagResolver;
  /**
   * The policy source for function-component modules. Absent for fixture
   * roots, where a fixture tag carries no package policy.
   */
  readonly policy?: (tag: string) => ComponentPolicy;
}

function readComponentSources(
  rootDir: URL = UI_SRC_DIR,
  host: ComponentScanHost = {},
): ComponentMeta[] {
  const metas: ComponentMeta[] = [];
  const skipped: string[] = [];
  const refused: string[] = [];
  const rootPath = resolve(fileURLToPath(rootDir));
  for (const entry of readdirSync(rootDir, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory() || !entry.name.startsWith('open-') || !entry.name.endsWith('.tsx')) {
      continue;
    }
    const source = readFileSync(`${entry.parentPath}/${entry.name}`, 'utf8');
    if (source.includes('extends OpenElement')) {
      metas.push(buildMeta(entry.name, source));
      continue;
    }
    const tag = host.site?.(entry.name) ?? null;
    if (tag === null) {
      skipped.push(entry.name);
      continue;
    }
    const read = readGeneratedElementFacts({ file: entry.name, source, tag });
    if (read.kind === 'admitted') {
      const status = parseStatus(source);
      if (host.policy !== undefined && status === undefined) {
        throw new Error(
          `open-*.tsx ${entry.name} must declare its authored stability row: add exactly ` +
            '`@status stable` or `@status experimental` on its own doc-comment line ' +
            '(S2-01). The published manifest status is derived from it, never restated in a table.',
        );
      }
      metas.push({
        origin: 'generated-element',
        file: entry.name,
        facts: read.facts,
        // Authored custom events stay a source-side fact on both lanes; the
        // emitted artifact carries no event table. The recognizer follows the
        // component's own local imports so a helper-owned dispatch is ONE
        // authored site, not a copy the component must repeat (S2-02).
        // S2-07: the entry module's events read the SAME compiler parse the
        // facts projection used; only non-component helper modules are parsed
        // by the recognizer itself.
        events: parseEventsAcrossModuleClosure(
          `${entry.parentPath}/${entry.name}`,
          source,
          rootPath,
          read.sourceFile,
        ),
        ...(status === undefined ? {} : { status }),
        ...(host.policy === undefined ? {} : { policy: host.policy(tag) }),
      });
      continue;
    }
    if (read.kind === 'refused') {
      refused.push(
        `open-*.tsx ${entry.name} was refused by the compiler generated-element lane:\n` +
          formatGeneratedElementRefusals(read.diagnostics),
      );
      continue;
    }
    skipped.push(entry.name);
  }
  if (refused.length > 0) {
    throw new Error(
      `${refused.join('\n\n')}\n\n` +
        'The file passes the component naming convention, so projecting no declaration would ' +
        'drop it from the manifest, the Custom Elements Manifest, the packed artifact and the ' +
        'API reference unnoticed.',
    );
  }
  if (skipped.length > 0) {
    throw new Error(
      `open-*.tsx files must declare \`export [default] class <Name> extends OpenElement\` ` +
        `or be admitted by the compiler generated-element lane: ${skipped.join(', ')} passed ` +
        'the naming convention but not either shape, so it would be dropped from the manifest, ' +
        'the Custom Elements Manifest, the packed artifact and the API reference unnoticed. ' +
        'Declare the component shape, or rename the file so it is not published. A ' +
        'function-component module needs a host-supplied generated-element site fact: under ' +
        '`src/` that is a published subpath `./open-<name>` whose target is ' +
        '`./src/open-<name>.tsx` in package.json exports; see docs/architecture/packages-and-distribution.md.',
    );
  }
  // The policy order is the published declaration order; the tag tie-break
  // keeps a root with several non-policy components (the test fixture roots)
  // deterministic instead of inheriting the filesystem's readdir order.
  const order = new Map(COMPONENT_ORDER.map((t, i) => [t, i]));
  const tagOf = (meta: ComponentMeta): string =>
    meta.origin === 'class' ? meta.tagName : meta.facts.tag;
  metas.sort((a, b) => {
    const byOrder = (order.get(tagOf(a)) ?? 999) - (order.get(tagOf(b)) ?? 999);
    return byOrder === 0 ? tagOf(a).localeCompare(tagOf(b)) : byOrder;
  });
  return metas;
}

/**
 * Project emitted-element facts into the internal manifest declaration.
 *
 * The declaration describes the EMITTED native class, which is what the lane
 * produced and shipped: `className`/`openElement.export` are the emitted
 * module's own named export. `superclassName` is deliberately absent — the
 * emitted class extends the non-public `OpenElementBase`, so there is no
 * truthful public superclass to name. `events` is absent because the function
 * lane has no authored custom-event surface; delivery policy is absent because
 * it is UI package policy, not a compiler fact (phase 1 adds no
 * `POLICY_BY_CLASS` entry).
 */
/**
 * The published delivery block: the ONE place a component's policy and its
 * package identity become `openElement`. Both lanes use it, so a class->function
 * migration cannot drop the Tailwind requirement, the SSR/DSD promise or the
 * stability row.
 *
 * ADR-0167: every component's internals author Tailwind utilities directly
 * (alpha15 S lane), so the compile is a REQUIREMENT of this package — the
 * component stylesheet is what carries the utilities into the shadow roots —
 * and the package owns the theme source that compile needs. A consumer that
 * admits this package declares NO Tailwind configuration and still gets styled
 * components; a consumer that disables the entry fails closed with a coded
 * diagnostic instead of shipping unstyled components.
 */
function openElementDelivery(
  policy: ComponentPolicy,
  status: ComponentStatus | undefined,
  module: string,
  exportName: string,
): NonNullable<OpenElementDeclaration['openElement']> {
  return {
    ssr: policy.ssr,
    dsd: policy.dsd,
    layer: policy.layer,
    hydrate: policy.hydrate,
    // The authored `@status` row; a fixture root without a policy supplies none.
    ...(status === undefined ? {} : { status }),
    module,
    export: exportName,
    tailwind: {
      required: true,
      sources: ['./src/theme.css'],
    },
  };
}

export interface GeneratedElementDeclarationOptions {
  /** Authored custom events parsed from the source (both lanes). */
  readonly events?: readonly OpenElementEvent[];
  /** The published policy row; absent for fixture roots with no package policy. */
  readonly policy?: ComponentPolicy;
  /** The authored `@status` row the published status derives from. */
  readonly status?: ComponentStatus;
}

/**
 * Project emitted-element facts into the internal manifest declaration.
 *
 * The declaration describes the EMITTED native class, which is what the lane
 * produced and shipped: `className`/`openElement.export` are the emitted
 * module's own named export. `superclassName` is deliberately absent — the
 * emitted class extends the non-public `OpenElementBase`, so there is no
 * truthful public superclass to name. Delivery policy and events are HOST
 * facts supplied by the caller (the shipped scan passes the package policy and
 * the source-parsed events; a fixture root passes neither), so the projection
 * stays a pure function of its inputs.
 */
export function buildGeneratedElementDeclaration(
  facts: GeneratedElementFacts,
  options: GeneratedElementDeclarationOptions = {},
): OpenElementDeclaration {
  return {
    tagName: facts.tag,
    className: facts.className,
    ...(facts.description === '' ? {} : { description: facts.description }),
    ...(facts.propertyOnly.length ? { propertyOnly: [...facts.propertyOnly] } : {}),
    ...(facts.attributes.length ? { attributes: [...facts.attributes] } : {}),
    ...(options.events?.length ? { events: [...options.events] } : {}),
    ...(facts.slots.length ? { slots: [...facts.slots] } : {}),
    ...(facts.cssParts.length ? { cssParts: [...facts.cssParts] } : {}),
    openElement: {
      ...(options.policy === undefined
        ? { module: facts.module, export: facts.exportName }
        : openElementDelivery(options.policy, options.status, facts.module, facts.exportName)),
      // The host root and the authored sheets are facts of the emitted element,
      // not package policy: the consuming build registers the style declaration
      // from them without re-reading or re-compiling the package source.
      root: facts.root,
      ...(facts.styles.length === 0 ? {} : { styles: [...facts.styles] }),
      // The compiler-emitted SSR host producer's name, published so a consuming
      // build can pair a PACKAGE island through the same `__registerSsrIsland`
      // channel a local island uses (ADR-0182; re-deriving the name from a
      // convention would be the drift that ADR forbids).
      ...(facts.ssrHostExport === undefined ? {} : { ssrHostExport: facts.ssrHostExport }),
    },
  };
}

function buildClassDeclaration(meta: ClassComponentMeta): OpenElementDeclaration {
  return {
    tagName: meta.tagName,
    className: meta.className,
    superclassName: 'OpenElement',
    description: meta.description,
    attributes: meta.attributes.length ? meta.attributes : undefined,
    events: meta.events.length ? meta.events : undefined,
    slots: meta.slots.length ? meta.slots : undefined,
    cssParts: meta.cssParts.length ? meta.cssParts : undefined,
    openElement: openElementDelivery(
      meta.policy,
      meta.status,
      `@openelement/ui/${meta.file.replace(/\.tsx$/, '')}`,
      meta.className,
    ),
  };
}

function buildDeclaration(meta: ComponentMeta): OpenElementDeclaration {
  return meta.origin === 'generated-element'
    ? buildGeneratedElementDeclaration(meta.facts, {
        events: meta.events,
        ...(meta.policy === undefined ? {} : { policy: meta.policy }),
        ...(meta.status === undefined ? {} : { status: meta.status }),
      })
    : buildClassDeclaration(meta);
}

export type GeneratedUiManifest = OpenElementPackageManifest & {
  /** JSON has no comment syntax; this is the generated-file header. */
  $comment: string;
};

/**
 * Build the manifest for one component root.
 *
 * `host` carries the two facts only a host can supply for function-component
 * modules: the site tag and the policy row. The shipped scan supplies both
 * (published `exports` subpaths + `POLICY_BY_TAG`); a fixture root supplies only
 * the site tags and no policy. The stability `status` is not a host fact: it is
 * derived from the component module's authored `@status` tag (S2-01).
 */
export function buildManifestFromRoot(
  rootDir: URL,
  host: ComponentScanHost = {},
): GeneratedUiManifest {
  const metas = readComponentSources(rootDir, host);
  const declarations = metas.map(buildDeclaration);
  // No `modules` block (#797): it emitted CEM-style paths like
  // `./open-card.js` that do not exist in the published package (`src/**`),
  // and the only manifest consumer (island-scanner) reads `declarations`.

  return {
    $comment:
      'GENERATED FILE - do not edit. Regenerate with: pnpm --filter @openelement/ui run generate:ui-manifest (drift gate: ui-manifest:check).',
    schemaVersion: '1.0.0',
    packageName: '@openelement/ui',
    version: pkgVersion,
    description: 'Semantic Web Component library for openElement',
    author: 'openElement',
    license: 'MIT',
    homepage: 'https://openelement.org',
    repository: 'https://github.com/open-element/openelement',
    declarations,
  };
}

/** The published `src/open-*.tsx` -> tag facts, read once from `exports`. */
const PUBLISHED_SITES = publishedGeneratedElementSites();

/**
 * The shipped manifest: the published components under `src/`. The live scan
 * supplies the two host facts — the published tag and the policy row — so a
 * function-component module migrates into this manifest without a second
 * registry.
 */
export function buildManifest(): GeneratedUiManifest {
  return buildManifestFromRoot(UI_SRC_DIR, {
    site: (file) => PUBLISHED_SITES.get(file) ?? null,
    policy: componentPolicy,
  });
}

if (import.meta.main) {
  const manifest = buildManifest();
  const text = formatJson(manifest);
  const target = OUT_FILE.pathname;
  if (process.argv.slice(2).includes('--check')) {
    let existing: string;
    try {
      existing = await readFile(OUT_FILE, 'utf8');
    } catch {
      console.error(
        `${target} is missing; run pnpm --filter @openelement/ui run generate:ui-manifest`,
      );
      process.exit(1);
    }
    if (existing !== text) {
      console.error(
        `${target} is stale; run pnpm --filter @openelement/ui run generate:ui-manifest`,
      );
      process.exit(1);
    }
    console.log(`UI manifest check passed (${manifest.declarations.length} declarations).`);
  } else {
    await writeFile(OUT_FILE, text);
    console.log(`Wrote ${manifest.declarations.length} declarations to ${target}`);
  }
}
