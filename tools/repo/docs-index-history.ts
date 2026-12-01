/**
 * Docs scanning and history: the per-document front-matter loader, the docs tree loader, the strictly typed history.json readers, and the recovered-path set that reconciles history entries with the tree.
 */
import { existsSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import type {
  DocMeta,
  DocStatus,
  DocsIndexDeps,
  DocsIndexViolation,
  HistoryEntry,
  HistoryFile,
} from './docs-index-model.ts';
import {
  ARCH_DIR,
  COMMIT_PATTERN,
  DATE_PATTERN,
  DOC_STATUSES,
  FRONT_MATTER_KEYS,
  GOVERNING_ENTRY_PATH,
  HISTORY_PATH,
  LEGACY_ADR_DIR,
  LEGACY_DIR,
  extractTitle,
  listDirIfExists,
  parseFrontMatter,
  readTextIfExists,
  report,
} from './docs-index-model.ts';
import { existedAtBaseline, listDeletedSince } from './docs-index-render.ts';

/** Read every document that carries front matter. */
function loadDoc(
  root: string,
  path: string,
  violations: DocsIndexViolation[],
): DocMeta | undefined {
  const absolute = join(root, path);
  const text = readTextIfExists(absolute);
  if (text === undefined) {
    report(violations, 'missing-document', path, 'document does not exist in the tree');
    return undefined;
  }
  const frontMatter = parseFrontMatter(text);
  if (frontMatter === undefined) {
    report(
      violations,
      'missing-front-matter',
      path,
      'document has no parseable `---` front matter block (status/topic/summary)',
    );
    return undefined;
  }
  const title = extractTitle(frontMatter.body);
  if (title === undefined) {
    report(violations, 'missing-title', path, 'document has no `# ` heading');
    return undefined;
  }
  for (const key of Object.keys(frontMatter.data)) {
    if (!(FRONT_MATTER_KEYS as readonly string[]).includes(key)) {
      report(
        violations,
        'unknown-front-matter-key',
        path,
        `unknown front-matter key ${JSON.stringify(key)}; allowed: ${FRONT_MATTER_KEYS.join(', ')}`,
      );
    }
  }
  const status = frontMatter.data['status'];
  if (status === undefined || !(DOC_STATUSES as readonly string[]).includes(status)) {
    report(
      violations,
      'invalid-status',
      path,
      `front matter status must be one of ${DOC_STATUSES.join(' | ')} (got ${JSON.stringify(status)})`,
    );
    return undefined;
  }
  const translationOf = frontMatter.data['translation_of'];
  if (translationOf !== undefined) {
    // Accept both a sibling-relative filename and a repo-relative path.
    const target = normalize(
      translationOf.startsWith('docs/') ? translationOf : join(dirname(path), translationOf),
    )
      .split('\\')
      .join('/');
    return {
      path,
      status: status as DocStatus,
      topic: '',
      summary: '',
      title,
      translationOf: target,
    };
  }
  const topic = frontMatter.data['topic'];
  const summary = frontMatter.data['summary'];
  if (topic === undefined || topic.trim() === '') {
    report(violations, 'missing-topic', path, 'front matter `topic` is required');
    return undefined;
  }
  if (summary === undefined || summary.trim() === '') {
    report(violations, 'missing-summary', path, 'front matter `summary` is required');
    return undefined;
  }
  if (topic.length > 100) {
    report(violations, 'topic-too-long', path, 'topic must be at most 100 characters');
    return undefined;
  }
  if (summary.length > 300) {
    report(violations, 'summary-too-long', path, 'summary must be at most 300 characters');
    return undefined;
  }
  return { path, status: status as DocStatus, topic, summary, title };
}

export function loadDocs(root: string, violations: DocsIndexViolation[]): DocMeta[] {
  const dir = join(root, ARCH_DIR);
  const listing = listDirIfExists(dir);
  if (listing === undefined) {
    report(violations, 'missing-directory', ARCH_DIR, 'the architecture directory does not exist');
    return [];
  }
  const files = listing
    .filter((name) => name.endsWith('.md') && name !== 'README.md')
    .sort()
    .map((name) => `${ARCH_DIR}/${name}`);
  const paths = [...files, GOVERNING_ENTRY_PATH];
  const docs = paths
    .map((path) => loadDoc(root, path, violations))
    .filter((doc): doc is DocMeta => doc !== undefined);

  // Translations inherit topic/summary from their target and are rendered with it.
  for (const doc of docs) {
    if (doc.translationOf === undefined) continue;
    const target = docs.find((candidate) => candidate.path === doc.translationOf);
    if (target === undefined) {
      report(
        violations,
        'translation-target-missing',
        doc.path,
        `translation_of points at ${JSON.stringify(doc.translationOf)}, which is not a listed document`,
      );
      continue;
    }
    if (target.translationOf !== undefined || target.status !== doc.status) {
      report(
        violations,
        'translation-target-invalid',
        doc.path,
        'a translation must point at a non-translation document with the same status',
      );
      continue;
    }
    doc.topic = target.topic;
    doc.summary = target.summary;
  }

  // One active document per topic (P6/ governance rule): translations excluded.
  const seen = new Map<string, string>();
  for (const doc of docs) {
    if (doc.status !== 'active' || doc.translationOf !== undefined) continue;
    const previous = seen.get(doc.topic);
    if (previous !== undefined) {
      report(
        violations,
        'duplicate-active-topic',
        doc.path,
        `topic ${JSON.stringify(doc.topic)} is already active at ${previous}`,
      );
    } else {
      seen.set(doc.topic, doc.path);
    }
  }
  return docs;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: string[] = [];
  for (const item of value) {
    const text = asString(item);
    if (text === undefined) return undefined;
    out.push(text);
  }
  return out;
}

export function loadHistory(
  root: string,
  violations: DocsIndexViolation[],
  deps: DocsIndexDeps,
): HistoryFile | undefined {
  const absolute = join(root, HISTORY_PATH);
  const historyText = readTextIfExists(absolute);
  if (historyText === undefined) {
    report(
      violations,
      'missing-history',
      HISTORY_PATH,
      'the removal/archive register does not exist',
    );
    return undefined;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(historyText);
  } catch (error) {
    report(violations, 'invalid-history-json', HISTORY_PATH, `cannot parse JSON: ${String(error)}`);
    return undefined;
  }
  if (raw === null || typeof raw !== 'object') {
    report(violations, 'invalid-history-json', HISTORY_PATH, 'register must be a JSON object');
    return undefined;
  }
  const object = raw as Record<string, unknown>;
  if (object['schemaVersion'] !== 1) {
    report(violations, 'invalid-history-schema', HISTORY_PATH, 'schemaVersion must be 1');
  }
  const baselineCommit = asString(object['baselineCommit']);
  if (baselineCommit === undefined || !COMMIT_PATTERN.test(baselineCommit)) {
    report(
      violations,
      'invalid-history-baseline',
      HISTORY_PATH,
      'baselineCommit must be the full 40-hex commit the register was opened at',
    );
    return undefined;
  }
  const rawEntries = object['entries'];
  if (!Array.isArray(rawEntries)) {
    report(violations, 'invalid-history-entries', HISTORY_PATH, 'entries must be an array');
    return undefined;
  }
  const entries: HistoryEntry[] = [];
  const seenPaths = new RecoveredPathSet();
  for (const [index, value] of rawEntries.entries()) {
    const where = `entries[${index}]`;
    if (value === null || typeof value !== 'object') {
      report(violations, 'invalid-history-entry', HISTORY_PATH, `${where} must be an object`);
      continue;
    }
    const entry = value as Record<string, unknown>;
    const kind = asString(entry['kind']);
    if (kind !== 'removed' && kind !== 'archived') {
      report(
        violations,
        'invalid-history-entry',
        HISTORY_PATH,
        `${where}.kind must be removed | archived`,
      );
      continue;
    }
    const path = asString(entry['path']);
    const date = asString(entry['date']);
    const title = asString(entry['title']);
    const carried = asString(entry['carried']);
    const nowLivesIn = asStringArray(entry['nowLivesIn']);
    const recoveryRaw = entry['recovery'];
    const recovery =
      recoveryRaw !== null && typeof recoveryRaw === 'object'
        ? (recoveryRaw as Record<string, unknown>)
        : undefined;
    const recoveryCommit = recovery === undefined ? undefined : asString(recovery['commit']);
    const recoveryPath = recovery === undefined ? undefined : asString(recovery['path']);
    if (
      path === undefined ||
      date === undefined ||
      title === undefined ||
      carried === undefined ||
      nowLivesIn === undefined ||
      recoveryCommit === undefined ||
      recoveryPath === undefined
    ) {
      report(
        violations,
        'invalid-history-entry',
        HISTORY_PATH,
        `${where} requires path, date, title, carried, nowLivesIn[], recovery.commit, recovery.path`,
      );
      continue;
    }
    if (!DATE_PATTERN.test(date)) {
      report(violations, 'invalid-history-entry', HISTORY_PATH, `${where}.date must be YYYY-MM-DD`);
    }
    if (!COMMIT_PATTERN.test(recoveryCommit)) {
      report(
        violations,
        'invalid-history-entry',
        HISTORY_PATH,
        `${where}.recovery.commit must be the full 40-hex commit`,
      );
    }
    for (const candidate of nowLivesIn) {
      if (!existsSync(join(root, candidate))) {
        report(
          violations,
          'history-successor-missing',
          HISTORY_PATH,
          `${where}.nowLivesIn names ${candidate}, which does not exist in the tree`,
        );
      }
    }
    const exists = existsSync(join(root, path));
    if (kind === 'removed') {
      if (recoveryPath !== path) {
        report(
          violations,
          'history-recovery-mismatch',
          HISTORY_PATH,
          `${where}: a removed document's recovery.path must equal its path`,
        );
      }
      if (exists) {
        report(
          violations,
          'history-removed-path-exists',
          HISTORY_PATH,
          `${where}: ${path} is registered as removed but still exists in the tree`,
        );
      }
      if (entry['noSuccessor'] !== true && entry['noSuccessor'] !== false) {
        report(
          violations,
          'invalid-history-entry',
          HISTORY_PATH,
          `${where}.noSuccessor is required for a removed document (true | false)`,
        );
      }
    } else {
      if (!path.startsWith(`${LEGACY_DIR}/`)) {
        report(
          violations,
          'history-archived-outside-legacy',
          HISTORY_PATH,
          `${where}: an archived entry must live under ${LEGACY_DIR}/`,
        );
      }
      if (!exists) {
        report(
          violations,
          'history-archived-path-missing',
          HISTORY_PATH,
          `${where}: ${path} is registered as archived but does not exist`,
        );
      }
      if (existsSync(join(root, recoveryPath))) {
        report(
          violations,
          'history-recovery-path-exists',
          HISTORY_PATH,
          `${where}: recovery.path ${recoveryPath} still exists in the tree; it should be the pre-move path`,
        );
      }
      const status = asString(entry['status']);
      if (status === undefined) {
        report(
          violations,
          'invalid-history-entry',
          HISTORY_PATH,
          `${where}.status is required for an archived record`,
        );
      }
    }
    if (seenPaths.has(path)) {
      report(
        violations,
        'duplicate-history-path',
        HISTORY_PATH,
        `${where}: ${path} is registered twice`,
      );
    }
    seenPaths.add(path);
    seenPaths.addRecovery(recoveryPath);
    entries.push({
      kind,
      path,
      date,
      title,
      carried,
      nowLivesIn,
      noSuccessor: entry['noSuccessor'] === true,
      status: asString(entry['status']),
      recovery: { commit: recoveryCommit, path: recoveryPath },
    });
  }

  // Every file in the archive must be registered (tree -> register direction).
  const archiveNames = listDirIfExists(join(root, LEGACY_ADR_DIR));
  if (archiveNames !== undefined) {
    for (const name of archiveNames.sort()) {
      if (!name.endsWith('.md')) continue;
      const path = `${LEGACY_ADR_DIR}/${name}`;
      if (!seenPaths.has(path)) {
        report(
          violations,
          'unregistered-archive',
          HISTORY_PATH,
          `${path} exists in the archive but has no history entry`,
        );
      }
    }
  }

  const deleted = listDeletedSince(root, baselineCommit, deps);
  if (deleted === undefined) {
    report(
      violations,
      'history-baseline-unreadable',
      HISTORY_PATH,
      `cannot read deletions since baseline ${baselineCommit}; the drift guard is blind without it`,
    );
  } else {
    for (const path of deleted) {
      // A path that is deleted only relative to the working branch, but never
      // existed at the baseline, is not a project-history removal (e.g. a file
      // added and removed inside the same unmerged change).
      if (!existedAtBaseline(root, baselineCommit, path, deps)) continue;
      if (!seenPaths.has(path) && !seenPaths.hasRecovery(path)) {
        report(
          violations,
          'unregistered-removal',
          HISTORY_PATH,
          `${path} was deleted since the baseline commit but has no history entry`,
        );
      }
    }
  }
  return { schemaVersion: 1, baselineCommit, entries };
}

class RecoveredPathSet {
  private readonly paths = new Set<string>();
  private readonly recovery = new Set<string>();

  has(path: string): boolean {
    return this.paths.has(path);
  }

  hasRecovery(path: string): boolean {
    return this.recovery.has(path);
  }

  add(path: string): void {
    this.paths.add(path);
  }

  addRecovery(path: string): void {
    this.recovery.add(path);
  }
}
