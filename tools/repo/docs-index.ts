/** Generate the architecture index from front matter and check links throughout docs/. */
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import type { Dirent } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import type { DocsIndexReport, DocsIndexViolation } from './docs-index-model.ts';
import {
  ARCH_INDEX_BLOCK,
  ARCH_INDEX_PATH,
  loadDocs,
  readTextIfExists,
  report,
  upsertBlock,
} from './docs-index-model.ts';
import { renderArchitectureIndex } from './docs-index-render.ts';

/** Resolve every relative link in `docs/`. */
export function checkDocsLinks(root: string): DocsIndexViolation[] {
  const violations: DocsIndexViolation[] = [];
  const walk = (dir: string): void => {
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const absolute = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules') continue;
        walk(absolute);
        continue;
      }
      if (!entry.name.endsWith('.md')) continue;
      const path = relative(root, absolute).split('\\').join('/');
      const text = readTextIfExists(absolute);
      if (text === undefined) continue;
      for (const match of text.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
        const target = match[1]!;
        if (
          target.startsWith('https://') ||
          target.startsWith('http://') ||
          target.startsWith('mailto:') ||
          target.startsWith('#')
        ) {
          continue;
        }
        const file = target.split('#')[0]!;
        if (file === '') continue;
        const resolved = resolve(dirname(absolute), file);
        if (!existsSync(resolved)) {
          report(
            violations,
            'broken-doc-link',
            path,
            `link target ${JSON.stringify(target)} does not resolve (from ${path})`,
          );
        }
      }
    }
  };
  walk(join(root, 'docs'));
  return violations;
}

function inspectIndex(root: string, write: boolean): DocsIndexReport {
  const violations: DocsIndexViolation[] = [];
  const docs = loadDocs(root, violations);
  const architectureIndex = renderArchitectureIndex(docs);
  const path = join(root, ARCH_INDEX_PATH);
  const text = readTextIfExists(path);
  if (text === undefined) {
    report(
      violations,
      'missing-index-file',
      ARCH_INDEX_PATH,
      'generated index file does not exist',
    );
  } else {
    const updated = upsertBlock(text, ARCH_INDEX_BLOCK, architectureIndex);
    if (!updated) {
      report(
        violations,
        'missing-generated-block',
        ARCH_INDEX_PATH,
        `file is missing the gen:begin/gen:end ${ARCH_INDEX_BLOCK} marker pair`,
      );
    } else if (updated.changed) {
      if (write) writeFileSync(path, updated.text);
      else
        report(
          violations,
          'index-drift',
          ARCH_INDEX_PATH,
          'generated block is stale. Run `vp run --filter @openelement/tools-repo docs-index:write`',
        );
    }
  }
  violations.push(...checkDocsLinks(root));
  return { docs, violations, architectureIndex };
}

export function checkDocsIndex(root = '.'): DocsIndexReport {
  return inspectIndex(root, false);
}

export function writeDocsIndex(root = '.'): DocsIndexReport {
  return inspectIndex(root, true);
}

function main(): number {
  const write = process.argv.includes('--write');
  let root = '.';
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith('--root=')) root = arg.slice('--root='.length);
  }
  const absoluteRoot = resolve(root);
  const result = write ? writeDocsIndex(absoluteRoot) : checkDocsIndex(absoluteRoot);
  if (result.violations.length > 0) {
    if (write) {
      console.error(`docs-index:write: ${result.violations.length} violation(s) remain:`);
    } else {
      console.error(`docs-index:check: ${result.violations.length} violation(s):`);
    }
    for (const violation of result.violations) {
      console.error(`  ${violation.kind}: ${violation.file}: ${violation.detail}`);
    }
    return 1;
  }
  console.log(
    `docs-index:${write ? 'write' : 'check'}: ${result.docs.length} documents indexed, links resolve.`,
  );
  return 0;
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  process.exitCode = main();
}
