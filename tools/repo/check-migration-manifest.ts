/**
 * check-migration-manifest.ts — the integrity gate for the SaaS Supabase
 * migration ledger.
 *
 * `apps/saas/supabase/migration-manifest.json` records the reviewed SHA-256 of
 * every migration file. It is a second truth next to the migration bytes: the
 * manifest is the only record that says "these bytes are the reviewed bytes",
 * so the two can drift silently — a migration can be edited after review, a new
 * migration can land undeclared, or a deleted migration can linger in the
 * manifest. Before this check existed the only comparison was the runbook's
 * manual `shasum` step, which nothing ran and nothing failed.
 *
 * The check fails closed on every disagreement:
 *
 *   - every declared migration recomputes its file's SHA-256 and must match;
 *   - the file set is diffed in BOTH directions: a declared migration with no
 *     file and a migration file with no manifest entry are both violations;
 *   - a missing/unreadable/malformed manifest, an unsupported manifest version,
 *     an unreadable migrations directory or file, a malformed digest or file
 *     name, and a duplicate file entry are violations;
 *   - an empty manifest or an empty migrations directory refuses a vacuous pass.
 *
 * The manifest is the reviewed record, so this check never rewrites it. A new
 * migration is recorded in the same reviewed change that adds its file (see
 * `docs/runbooks/supabase-migrations.md`); an existing digest is never edited
 * to match changed bytes.
 *
 * CLI:
 *   node tools/repo/check-migration-manifest.ts [--root=<dir>]
 * Exit 0 = the manifest and the migration bytes agree; 1 = at least one
 * violation (printed with its path and kind).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { emitSummary } from './checker-io.ts';
import { sha256HexSync } from '../lib/deterministic-tar.ts';

/** The reviewed digest ledger, relative to the repository root. */
export const MANIFEST_PATH = 'apps/saas/supabase/migration-manifest.json';
/** The ordered migration set, relative to the repository root. */
export const MIGRATIONS_DIR = 'apps/saas/supabase/migrations';
/** The only manifest schema this check knows; a new schema needs this reader updated. */
export const MANIFEST_VERSION = 1;
/** The migration file spelling Supabase applies in order. */
export const MIGRATION_FILE_PATTERN = /^\d{14}_[A-Za-z0-9_]+\.sql$/;
/** A lowercase hex SHA-256 digest. */
export const SHA256_PATTERN = /^[0-9a-f]{64}$/;

export interface MigrationManifestEntry {
  file: string;
  sha256: string;
}

export type MigrationManifestViolationKind =
  | 'manifest-missing'
  | 'manifest-malformed'
  | 'manifest-version'
  | 'entry-malformed'
  | 'entry-duplicate'
  | 'migrations-dir-unreadable'
  | 'declared-file-missing'
  | 'file-not-declared'
  | 'file-unreadable'
  | 'digest-mismatch'
  | 'vacuous';

export interface MigrationManifestViolation {
  kind: MigrationManifestViolationKind;
  /** Repository-relative path of the manifest or the migration file. */
  path: string;
  detail: string;
}

export interface MigrationManifestReport {
  /** Manifest entries that parsed as `{ file, sha256 }` pairs. */
  declaredCount: number;
  /** `.sql` migration files on disk. */
  diskCount: number;
  /** Declared migrations whose recomputed digest matched. */
  verifiedCount: number;
  violations: MigrationManifestViolation[];
}

/**
 * The three readings the check consumes. Callers hand in a synthetic set in
 * tests and the on-disk adapter in the CLI; `undefined` means "could not be
 * read", which is always a violation (never an empty set).
 */
export interface MigrationManifestSources {
  manifestText: string | undefined;
  listMigrationFiles: () => string[] | undefined;
  readMigrationFile: (file: string) => Uint8Array | undefined;
}

interface ParsedManifest {
  entries: MigrationManifestEntry[];
  version: number | undefined;
  /**
   * Set when the document cannot be read at all (bad JSON, wrong shape,
   * unsupported version): entry-level verification would then compare against a
   * document this check does not understand, so the check stops instead.
   */
  fatal: boolean;
  violations: MigrationManifestViolation[];
}

/** Parse and structurally validate one manifest document. */
export function parseMigrationManifest(text: string): ParsedManifest {
  const violations: MigrationManifestViolation[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return {
      entries: [],
      version: undefined,
      fatal: true,
      violations: [
        {
          kind: 'manifest-malformed',
          path: MANIFEST_PATH,
          detail: `not valid JSON: ${(error as Error).message}`,
        },
      ],
    };
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return {
      entries: [],
      version: undefined,
      fatal: true,
      violations: [
        {
          kind: 'manifest-malformed',
          path: MANIFEST_PATH,
          detail: 'the document root must be an object with `version` and `migrations`',
        },
      ],
    };
  }
  const record = parsed as Record<string, unknown>;
  const rawVersion = record.version;
  const version = typeof rawVersion === 'number' ? rawVersion : undefined;
  if (version !== MANIFEST_VERSION) {
    violations.push({
      kind: 'manifest-version',
      path: MANIFEST_PATH,
      detail: `unsupported manifest version ${JSON.stringify(rawVersion)}; this check reads version ${MANIFEST_VERSION}`,
    });
  }
  if (!Array.isArray(record.migrations)) {
    return {
      entries: [],
      version,
      fatal: true,
      violations: [
        ...violations,
        {
          kind: 'manifest-malformed',
          path: MANIFEST_PATH,
          detail: '`migrations` must be an array of { file, sha256 } records',
        },
      ],
    };
  }

  const entries: MigrationManifestEntry[] = [];
  const declared = new Set<string>();
  record.migrations.forEach((raw, index) => {
    const where = `${MANIFEST_PATH}: migrations[${index}]`;
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      violations.push({
        kind: 'entry-malformed',
        path: MANIFEST_PATH,
        detail: `${where} is not an object with \`file\` and \`sha256\``,
      });
      return;
    }
    const entry = raw as Record<string, unknown>;
    const file = entry.file;
    const sha256 = entry.sha256;
    if (typeof file !== 'string' || !MIGRATION_FILE_PATTERN.test(file)) {
      violations.push({
        kind: 'entry-malformed',
        path: MANIFEST_PATH,
        detail: `${where}: \`file\` must be a migration file name matching ${MIGRATION_FILE_PATTERN}`,
      });
      return;
    }
    if (typeof sha256 !== 'string' || !SHA256_PATTERN.test(sha256)) {
      violations.push({
        kind: 'entry-malformed',
        path: MANIFEST_PATH,
        detail: `${where}: \`sha256\` must be 64 lowercase hex characters`,
      });
      return;
    }
    if (declared.has(file)) {
      violations.push({
        kind: 'entry-duplicate',
        path: MANIFEST_PATH,
        detail: `${where}: migration ${file} is declared more than once`,
      });
      return;
    }
    declared.add(file);
    entries.push({ file, sha256 });
  });
  return { entries, version, fatal: version !== MANIFEST_VERSION, violations };
}

/**
 * Compare one manifest reading against one migrations-directory reading.
 * Bidirectional: both "declared but absent" and "present but undeclared" are
 * violations, because either direction makes the manifest a second truth.
 */
export function checkMigrationManifest(sources: MigrationManifestSources): MigrationManifestReport {
  const violations: MigrationManifestViolation[] = [];
  const report = (
    declaredCount: number,
    diskCount: number,
    verifiedCount: number,
  ): MigrationManifestReport => ({ declaredCount, diskCount, verifiedCount, violations });

  if (sources.manifestText === undefined) {
    violations.push({
      kind: 'manifest-missing',
      path: MANIFEST_PATH,
      detail: 'the reviewed migration digest ledger could not be read',
    });
    return report(0, 0, 0);
  }
  const parsed = parseMigrationManifest(sources.manifestText);
  violations.push(...parsed.violations);
  if (parsed.fatal) return report(parsed.entries.length, 0, 0);

  const diskFiles = sources.listMigrationFiles();
  if (diskFiles === undefined) {
    violations.push({
      kind: 'migrations-dir-unreadable',
      path: MIGRATIONS_DIR,
      detail: 'the migrations directory could not be read — refusing a vacuous pass',
    });
    return report(parsed.entries.length, 0, 0);
  }
  const files = [...diskFiles].sort();
  const diskSet = new Set(files);
  const declaredSet = new Set(parsed.entries.map((entry) => entry.file));
  let verifiedCount = 0;

  for (const entry of parsed.entries) {
    const path = join(MIGRATIONS_DIR, entry.file);
    if (!diskSet.has(entry.file)) {
      violations.push({
        kind: 'declared-file-missing',
        path,
        detail: 'the manifest declares this migration but the file does not exist',
      });
      continue;
    }
    const bytes = sources.readMigrationFile(entry.file);
    if (bytes === undefined) {
      violations.push({
        kind: 'file-unreadable',
        path,
        detail: 'the migration file exists but could not be read',
      });
      continue;
    }
    const actual = sha256HexSync(bytes);
    if (actual !== entry.sha256) {
      violations.push({
        kind: 'digest-mismatch',
        path,
        detail: `SHA-256 mismatch: manifest ${entry.sha256}, file ${actual}`,
      });
      continue;
    }
    verifiedCount++;
  }
  for (const file of files) {
    if (declaredSet.has(file)) continue;
    violations.push({
      kind: 'file-not-declared',
      path: join(MIGRATIONS_DIR, file),
      detail: 'the migration file exists but the manifest does not declare it',
    });
  }
  if (parsed.entries.length === 0) {
    violations.push({
      kind: 'vacuous',
      path: MANIFEST_PATH,
      detail: 'the manifest declares no migrations — refusing a vacuous pass',
    });
  }
  if (files.length === 0) {
    violations.push({
      kind: 'vacuous',
      path: MIGRATIONS_DIR,
      detail: 'the migrations directory holds no `.sql` files — refusing a vacuous pass',
    });
  }
  return report(parsed.entries.length, files.length, verifiedCount);
}

/** Read the manifest and migrations from one repository root and check them. */
export function checkMigrationManifestOnDisk(root: string): MigrationManifestReport {
  let manifestText: string | undefined;
  try {
    manifestText = readFileSync(join(root, MANIFEST_PATH), 'utf8');
  } catch {
    manifestText = undefined;
  }
  return checkMigrationManifest({
    manifestText,
    listMigrationFiles: () => {
      try {
        return readdirSync(join(root, MIGRATIONS_DIR)).filter((entry) => entry.endsWith('.sql'));
      } catch {
        return undefined;
      }
    },
    readMigrationFile: (file) => {
      try {
        return readFileSync(join(root, MIGRATIONS_DIR, file));
      } catch {
        return undefined;
      }
    },
  });
}

function formatViolation(violation: MigrationManifestViolation): string {
  return `${violation.path}: ${violation.kind}: ${violation.detail}`;
}

function main(): void {
  const arg = process.argv.slice(2).find((token) => token.startsWith('--root='));
  const root = resolve(
    arg !== undefined
      ? arg.slice('--root='.length)
      : fileURLToPath(new URL('../..', import.meta.url)),
  );
  const report = checkMigrationManifestOnDisk(root);
  if (report.violations.length > 0) {
    console.error(
      `migration-manifest:check: ${report.violations.length} violation(s) against ${MANIFEST_PATH}:`,
    );
    for (const violation of report.violations) console.error(`  ${formatViolation(violation)}`);
    process.exit(1);
  }
  emitSummary(
    `migration-manifest:check: ${report.diskCount} migration file(s), ${report.declaredCount} ` +
      `declared, ${report.verifiedCount} digest(s) verified — the manifest and the reviewed ` +
      'bytes agree.',
  );
}

if (import.meta.main) main();
