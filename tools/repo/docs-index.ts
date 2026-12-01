/**
 * docs-index.ts — the current-view generator and drift guard for the docs tree.
 *
 * P6 (design constitution): "the repository must not grow a second source of
 * truth beside [a standard artifact] … Unavoidable copies ship with a drift
 * guard." The hand-maintained `docs/TRUTH.md` was such a copy and drifted on the
 * day it landed; this tool replaces it with the P6 shape the repository already
 * uses for `interface:snapshot` and the agent-contract derived blocks:
 *
 *   - the authority is the record itself: a YAML-ish front-matter block at the
 *     top of every governing document (`status:` `topic:` `summary:`, and
 *     `translation_of:` for the zh twin), plus the ADRs' own `- Status:` lines
 *     (read by check-adr-index.ts) and `docs/history.json` for documents that
 *     left the tree;
 *   - the view is generated: the blocks between the `gen:begin` / `gen:end`
 *     HTML comments in `docs/architecture/README.md` and
 *     `docs/legacy/README.md`;
 *   - the drift guard is this file's `--check` mode: it renders the expected
 *     blocks and byte-compares them, validates every front matter, validates the
 *     history register against the tree (and against the deletions since its
 *     baseline commit), and resolves every relative link in `docs/**` outside
 *     the read-only archive.
 *
 * `--write` regenerates the blocks; a hand edit then fails the check. Wiring:
 * `@openelement/tools-repo#docs-index:check` in `gate:source`, in the CI lint
 * governance step, and in `.githooks/pre-push`.
 *
 * Usage: node tools/repo/docs-index.ts [--root=<dir>] [--write]
 */

import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import type { Dirent } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import type { DocsIndexDeps, DocsIndexReport, DocsIndexViolation } from './docs-index-model.ts';
import {
  ARCH_INDEX_BLOCK,
  ARCH_INDEX_PATH,
  LEGACY_BLOCK,
  LEGACY_DIR,
  LEGACY_README_PATH,
  readTextIfExists,
  report,
  upsertBlock,
} from './docs-index-model.ts';
import { loadDocs, loadHistory } from './docs-index-history.ts';
import { renderArchitectureIndex, renderLegacyRegister } from './docs-index-render.ts';

/** Resolve every relative link in `docs/**` outside the read-only archive. */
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
        if (absolute.endsWith(LEGACY_DIR) || absolute.endsWith('node_modules')) continue;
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

/** Check the current view against its authorities. */
export function checkDocsIndex(root = '.', deps: DocsIndexDeps = {}): DocsIndexReport {
  const violations: DocsIndexViolation[] = [];
  const docs = loadDocs(root, violations);
  const history = loadHistory(root, violations, deps);
  const architectureIndex = history === undefined ? '' : renderArchitectureIndex(docs, root);
  const legacyRegister = history === undefined ? '' : renderLegacyRegister(history);

  const checkBlock = (path: string, name: string, body: string): void => {
    const absolute = join(root, path);
    const text = readTextIfExists(absolute);
    if (text === undefined) {
      report(violations, 'missing-index-file', path, 'generated index file does not exist');
      return;
    }
    const updated = upsertBlock(text, name, body);
    if (updated === undefined) {
      report(
        violations,
        'missing-generated-block',
        path,
        `file is missing the gen:begin/gen:end ${name} marker pair`,
      );
      return;
    }
    if (updated.changed) {
      report(
        violations,
        'index-drift',
        path,
        'generated block does not match its authorities; run `vp run --filter @openelement/tools-repo docs-index:write`',
      );
    }
  };
  if (history !== undefined) {
    checkBlock(ARCH_INDEX_PATH, ARCH_INDEX_BLOCK, architectureIndex);
    checkBlock(LEGACY_README_PATH, LEGACY_BLOCK, legacyRegister);
  }
  violations.push(...checkDocsLinks(root));
  return { docs, history, violations, architectureIndex, legacyRegister };
}

/** Regenerate the generated blocks in place. */
export function writeDocsIndex(root = '.', deps: DocsIndexDeps = {}): DocsIndexReport {
  const reportResult = checkDocsIndex(root, deps);
  if (reportResult.history === undefined) return reportResult;
  const blocks: Array<[string, string]> = [
    [ARCH_INDEX_PATH, 'architecture'],
    [LEGACY_README_PATH, 'legacy'],
  ];
  for (const [path] of blocks) {
    const absolute = join(root, path);
    const name = path === ARCH_INDEX_PATH ? ARCH_INDEX_BLOCK : LEGACY_BLOCK;
    const body =
      path === ARCH_INDEX_PATH ? reportResult.architectureIndex : reportResult.legacyRegister;
    const text = readTextIfExists(absolute);
    if (text === undefined) continue;
    const updated = upsertBlock(text, name, body);
    if (updated !== undefined && updated.changed) writeFileSync(absolute, updated.text);
  }
  // Re-run the check after writing so the exit status reflects the written tree.
  return checkDocsIndex(root, deps);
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
      console.error(
        `docs-index:write: regenerated the generated blocks but ${result.violations.length} violation(s) remain:`,
      );
    } else {
      console.error(`docs-index:check: ${result.violations.length} violation(s):`);
    }
    for (const violation of result.violations) {
      console.error(`  ${violation.kind}: ${violation.file}: ${violation.detail}`);
    }
    return 1;
  }
  const entries = result.history?.entries.length ?? 0;
  const active = result.docs.filter((doc) => doc.status === 'active').length;
  const historical = result.docs.length - active;
  if (write) {
    console.log(
      `docs-index:write: regenerated the current view (${active} active, ${historical} historical, ${entries} history entries).`,
    );
  } else {
    console.log(
      `docs-index:check: current view is generated, links resolve (${active} active document(s), ${historical} historical record(s), ${entries} archive/removal entr(ies)).`,
    );
  }
  return 0;
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  process.exitCode = main();
}
