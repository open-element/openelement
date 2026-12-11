import { readdirSync } from 'node:fs';
import { join } from 'pathe';
import {
  buildOutputPathResolver,
  readCanonicalRegularFile,
  rewriteCanonicalRegularFile,
} from './build-output-path.ts';

interface HtmlFileEntry {
  absolutePath: string;
  relativePath: string;
}

/**
 * Single deterministic directory walker shared by SSG post-processing,
 * sitemap generation, island manifests, and build artifact collection (#710).
 * Dotfiles are skipped and entries are sorted for stable output.
 */
export function walkFileEntries(
  root: string,
  extension?: string,
  relativeDir = '',
): HtmlFileEntry[] {
  const files: HtmlFileEntry[] = [];
  try {
    const entries = readdirSync(join(root, relativeDir), { withFileTypes: true })
      .filter((entry) => !entry.name.startsWith('.'))
      .sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      const relativePath = relativeDir ? join(relativeDir, entry.name) : entry.name;
      if (entry.isDirectory()) files.push(...walkFileEntries(root, extension, relativePath));
      else if (entry.isFile() && (!extension || entry.name.endsWith(extension))) {
        files.push({ absolutePath: join(root, relativePath), relativePath });
      }
    }
  } catch {
    // Output directory may not exist yet.
  }
  return files;
}

/** Walk all .html files under root. */
export function walkHtmlFileEntries(root: string, relativeDir = ''): HtmlFileEntry[] {
  return walkFileEntries(root, '.html', relativeDir);
}

/** Validate the complete current HTML inventory before any document is changed. */
export function htmlOutputFiles(root: string, files?: readonly string[]): HtmlFileEntry[] {
  const candidates = files ?? walkHtmlFileEntries(root).map((file) => file.relativePath);
  const resolveFile = buildOutputPathResolver(root);
  return [...new Set(candidates)]
    .filter((file) => file.endsWith('.html'))
    .sort()
    .map((relativePath) => ({
      relativePath,
      absolutePath: resolveFile(relativePath),
    }));
}

export function readHtmlOutput(file: HtmlFileEntry): string {
  return readCanonicalRegularFile(
    file.absolutePath,
    `Expected a canonical HTML output file at ${file.relativePath}`,
  ).bytes.toString('utf8');
}

export function writeHtmlOutput(file: HtmlFileEntry, content: string): void {
  rewriteCanonicalRegularFile(file.absolutePath, content);
}

/**
 * Visit each HTML file under dir. The visitor receives the file content and
 * absolute path; returning a string overwrites the file, null leaves it as-is.
 */
export function visitHtmlFiles(
  dir: string,
  visitor: (content: string, fullPath: string) => string | null,
): void {
  for (const entry of htmlOutputFiles(dir)) {
    const content = readHtmlOutput(entry);
    const result = visitor(content, join(dir, entry.relativePath));
    if (result !== null) writeHtmlOutput(entry, result);
  }
}
