/**
 * site content collection pipeline.
 *
 * The site's article collections used to be served by the adapter's Vite
 * content plugin. That adapter dissolved into the packages (ADR-0148), and the
 * site only ever needed the build-time half of it: parse frontmatter, validate
 * it against a declarative schema, render Markdown, and emit a typed
 * data module. That build-time half lives here.
 *
 * The schema shape is unchanged from the adapter so `content-collections.ts`
 * stays a pure declaration, and the emitted module keeps the same exported
 * surface (`pages`, `getPage`, `GeneratedCollectionEntry`) that the site's
 * routes and tests consume.
 */

import { HOME_COUNTER_FIGURE_PLACEHOLDERS } from '../app/data/home-measurements.ts';
import matter from 'gray-matter';
import type { Article } from '@openelement/oros/generator';
import { relative, dirname } from 'node:path';
import { createInstallCommand } from '@openelement/create/install-command';
import { quickstartCommandCount } from './quickstart.ts';
import { readFile, readdir } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Primitive frontmatter field types supported by content collections. */
export type CollectionFieldType = 'string' | 'number' | 'boolean' | 'string[]';

/** Declarative definition of one frontmatter field (type, required, default). */
export interface CollectionFieldDefinition {
  type: CollectionFieldType;
  required?: boolean;
  default?: unknown;
}

/** Context handed to a collection schema's `transform` hook. */
export interface CollectionSchemaContext {
  collection: string;
  fileName: string;
  filePath: string;
  slug: string;
}

/** The slug/frontmatter result a collection schema `transform` returns. */
export interface CollectionSchemaResult {
  slug?: string;
  frontmatter: Record<string, unknown>;
}

/**
 * Declarative fields keep generated modules typed. `transform` covers values
 * derived from filenames (for example the site's locale suffix) without making
 * that convention part of the schema engine.
 */
export interface CollectionSchema {
  fields: Record<string, CollectionFieldType | CollectionFieldDefinition>;
  transform?: (
    frontmatter: Record<string, unknown>,
    context: CollectionSchemaContext,
  ) => CollectionSchemaResult;
}

/** Configuration of one content collection (directory, base path, schema). */
export interface CollectionOptions {
  contentDir: string;
  basePath?: string;
  schema?: CollectionSchema;
  metadataOnly?: boolean;
}

/** One loaded collection entry: slug, validated frontmatter and rendered HTML. */
export interface CollectionEntry {
  slug: string;
  locale?: string;
  frontmatter: Record<string, unknown>;
  content: string;
  html: string;
  outline: Article['outline'];
}

/** Trust boundary for collection HTML.
 *
 * Collection sources are first-party repository files (`www/content/**`); the
 * rendered Markdown is emitted as-is at the same trust level as `trustedHtml`.
 * Do NOT point a collection at untrusted input (user uploads, CMS output,
 * third-party HTML) without sanitizing that data at your own system boundary
 * before it reaches the collection loader: this module provides no HTML
 * sanitizer.
 */
export function trustCollectionHtml(html: string): string {
  return html;
}

function definition(
  value: CollectionFieldType | CollectionFieldDefinition,
): CollectionFieldDefinition {
  return typeof value === 'string' ? { type: value } : value;
}

function matchesType(value: unknown, type: CollectionFieldType): boolean {
  if (type === 'string[]') {
    return Array.isArray(value) && value.every((item) => typeof item === 'string');
  }
  if (type === 'string') return typeof value === 'string';
  if (type === 'number') return typeof value === 'number';
  return typeof value === 'boolean';
}

export function validateCollectionFrontmatter(
  schema: CollectionSchema | undefined,
  input: Record<string, unknown>,
  context: CollectionSchemaContext,
): CollectionSchemaResult {
  if (!schema) return { frontmatter: input };

  const frontmatter: Record<string, unknown> = {};
  for (const [name, rawDefinition] of Object.entries(schema.fields)) {
    const field = definition(rawDefinition);
    let value = input[name];
    if (value === undefined && field.default !== undefined) value = field.default;
    if (value === undefined) {
      if (field.required) {
        throw new Error(
          `[content:${context.collection}] ${context.fileName}: frontmatter.${name} is required`,
        );
      }
      continue;
    }
    // YAML parsers commonly materialize unquoted ISO dates as Date objects;
    // collection schemas expose stable JSON/string data to generated modules.
    if (field.type === 'string' && value instanceof Date) {
      value = value.toISOString().split('T')[0];
    }
    if (!matchesType(value, field.type)) {
      throw new Error(
        `[content:${context.collection}] ${context.fileName}: frontmatter.${name} must be ${field.type}`,
      );
    }
    frontmatter[name] = value;
  }
  return schema.transform?.(frontmatter, context) ?? { frontmatter };
}

export function collectionFieldTypeScript(value: CollectionFieldType | CollectionFieldDefinition): {
  type: string;
  optional: boolean;
} {
  const field = definition(value);
  const type = field.type === 'string[]' ? 'string[]' : field.type;
  return { type, optional: !field.required && field.default === undefined };
}

/**
 * Resolve the site's computed-placeholder set in authored Markdown.
 *
 * `{{INSTALL_COMMAND}}` is the create CLI's canonical install command (#1414):
 * the guides interpolate it instead of copying flags, so the documented
 * command cannot drift from the one the CLI prints. The published example uses
 * the project name the guides' own next line (`cd my-app`) refers to.
 *
 * `{{PACKAGE_COUNT}}` is the number of packages the release record carries
 * (docs/release/release-state.json `packages`), so a hand-written count cannot
 * go stale the way the "4 packages" gate table did when the surface grew. The
 * placeholder is locale-neutral (a digit); the surrounding noun stays authored
 * text. Read once per process and fail-closed: a placeholder must never
 * silently render as a stale or empty number.
 *
 * `{{UI_COMPONENT_COUNT}}` is the `@openelement/ui` component count, read from
 * the package's own generated manifest (packages/ui/src/generated-manifest.json
 * `declarations`): the design-system page's "ten reusable Web Components"
 * outlived the retirement sweep that left six, and a count with a manifest
 * owner cannot drift again.
 *
 * Resolution lives in the content loader — the one seam every consumer of
 * authored content goes through (the data generator, nav/sitemap/RSS emitters,
 * and the content tests) — so a placeholder can never reach a generated module,
 * an emitted artifact, or a test. Each string has exactly one owner
 * (packages/create/src/install-command.ts, the release record, and the ui
 * manifest), and www/tools/generate-install-command.ts fails the build when a
 * display copy of the command drifts from it.
 */
function releasePackageCount(): number {
  const path = fileURLToPath(new URL('../../docs/release/release-state.json', import.meta.url));
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as { packages?: unknown };
  if (!Array.isArray(parsed.packages) || parsed.packages.length === 0) {
    throw new Error(
      `content placeholders: ${path} carries no packages array — ` +
        'the package count cannot be derived.',
    );
  }
  return parsed.packages.length;
}

/**
 * The `@openelement/ui` component surface: the declarations the package's own
 * generated manifest carries. It is the ONE count site copy may print — the
 * design-system page claimed "ten reusable Web Components" while the manifest
 * declared six (open-button, open-input, open-theme-toggle, open-code-block,
 * open-dialog, open-dropdown), and a hand-written number cannot be checked
 * against anything. Fail closed: a manifest without declarations throws
 * instead of rendering a zero.
 */
function uiComponentCount(): number {
  const path = fileURLToPath(
    new URL('../../packages/ui/src/generated-manifest.json', import.meta.url),
  );
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as {
    packageName?: unknown;
    declarations?: unknown;
  };
  if (parsed.packageName !== '@openelement/ui' || !Array.isArray(parsed.declarations)) {
    throw new Error(
      `content placeholders: ${path} is not the ui package manifest — ` +
        'the component count cannot be derived.',
    );
  }
  if (parsed.declarations.length === 0) {
    throw new Error(
      `content placeholders: ${path} declares no components — ` +
        'the component count cannot be derived.',
    );
  }
  return parsed.declarations.length;
}

export const CONTENT_PLACEHOLDERS: Readonly<Record<string, string>> = {
  ...HOME_COUNTER_FIGURE_PLACEHOLDERS,
  '{{INSTALL_COMMAND}}': createInstallCommand('my-app'),
  '{{PACKAGE_COUNT}}': String(releasePackageCount()),
  '{{UI_COMPONENT_COUNT}}': String(uiComponentCount()),
  // The quickstart sequence's length, parsed from getting-started's Install
  // fence (lib/quickstart.ts, whose first step is the canonical install command
  // above): the guides' count sentences read it instead of restating it, and
  // check:install-command holds the fence's own prose count to the same number.
  '{{QUICKSTART_COMMAND_COUNT}}': String(quickstartCommandCount()),
};

function resolveContentPlaceholders(text: string): string {
  let resolved = text;
  for (const [token, value] of Object.entries(CONTENT_PLACEHOLDERS)) {
    if (resolved.includes(token)) resolved = resolved.replaceAll(token, value);
  }
  return resolved;
}

// The two collections share one Core session. Metadata-only tools skip Shiki.
export async function renderArticles(root: string) {
  const { renderSiteArticles } = await import('./markdown.ts');
  return renderSiteArticles(
    [relative(process.cwd(), root).replaceAll('\\', '/') + '/**/*.md'],
    resolveContentPlaceholders,
  );
}

/** Load a content collection from disk: parse frontmatter, validate the schema, render Markdown. */
export async function loadCollectionData(
  name: string,
  options: CollectionOptions,
  rendered?: Map<string, Article>,
): Promise<CollectionEntry[]> {
  const articles = options.metadataOnly
    ? undefined
    : (rendered ?? (await renderArticles(dirname(options.contentDir))));
  let fileNames: string[];
  try {
    fileNames = [];
    for (const entry of await readdir(options.contentDir, { withFileTypes: true })) {
      if (entry.isFile()) fileNames.push(entry.name);
    }
  } catch {
    return [];
  }
  fileNames.sort();

  const entries: CollectionEntry[] = [];
  for (const fileName of fileNames) {
    if (!fileName.endsWith('.md') && !fileName.endsWith('.mdx')) continue;
    const filePath = `${options.contentDir}/${fileName}`;
    const source = await readFile(filePath, 'utf8');
    const parsed = matter(source);
    // Resolve before rendering so both the stored `content` and the rendered
    // `html` carry the same computed text.
    parsed.content = resolveContentPlaceholders(parsed.content);
    const initialSlug = fileName.replace(/\.mdx?$/, '');
    const result = validateCollectionFrontmatter(
      options.schema,
      parsed.data as Record<string, unknown>,
      { collection: name, fileName, filePath, slug: initialSlug },
    );
    const article = articles?.get('/' + name + '/' + initialSlug);
    if (
      !options.metadataOnly &&
      (!article ||
        article.lang !== result.frontmatter.locale ||
        article.title !== result.frontmatter.title)
    ) {
      throw Error('Oros article metadata mismatch: ' + filePath);
    }
    entries.push({
      slug: result.slug ?? initialSlug,
      ...(typeof result.frontmatter.locale === 'string'
        ? { locale: result.frontmatter.locale }
        : {}),
      frontmatter: result.frontmatter,
      content: parsed.content,
      html: trustCollectionHtml(article?.html ?? ''),
      outline: article?.outline ?? [],
    });
  }
  return entries;
}

/** Serialize loaded collection entries into the generated typed data module source. */
export function writeCollectionDataModule(
  name: string,
  entries: CollectionEntry[],
  options: CollectionOptions,
): string {
  const fields = options.schema
    ? Object.entries(options.schema.fields).map(([fieldName, raw]) => {
        const field = collectionFieldTypeScript(raw);
        return `    ${JSON.stringify(fieldName)}${field.optional ? '?' : ''}: ${field.type};`;
      })
    : ['    [key: string]: unknown;'];
  const localeField = options.schema?.fields.locale;
  const locale = localeField ? collectionFieldTypeScript(localeField) : null;
  const localeDeclaration =
    locale?.type === 'string' && !locale.optional ? '  locale: string;' : '  locale?: string;';
  return [
    `// Auto-generated by tools/generate-site-content-data.ts from collection:${name} - do not edit`,
    'export interface GeneratedCollectionEntry {',
    '  slug: string;',
    localeDeclaration,
    '  frontmatter: {',
    ...fields,
    '  };',
    '  content: string;',
    '  html: string;',
    '  outline: {id: string; label: string; level: 2 | 3}[];',
    '}',
    '',
    `export const pages: GeneratedCollectionEntry[] = ${JSON.stringify(entries, null, 2)};`,
    '',
    'export function getPage(slug: string, locale?: string): GeneratedCollectionEntry | undefined {',
    '  return pages.find((page) => page.slug === slug && (locale === undefined || page.locale === locale));',
    '}',
    '',
  ].join('\n');
}
