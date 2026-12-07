/**
 * check-migration-manifest.test.ts — negative proof for the migration-ledger
 * integrity gate.
 *
 * The gate exists because `apps/saas/supabase/migration-manifest.json` is a
 * second truth next to the reviewed migration bytes and nothing compared them:
 * the runbook's manual `shasum` step had no reader, so an edited-after-review
 * migration, an undeclared migration and a manifest entry whose file was gone
 * were all green everywhere. A check that only reports "0 violations on today's
 * tree" would prove nothing about that, so this file pins the failure direction
 * of every rule:
 *
 *   - digest recomputation: a changed file and a hand-edited digest both report
 *     `digest-mismatch` with both digests;
 *   - both directions of the set diff: `file-not-declared` and
 *     `declared-file-missing` each report the offending path;
 *   - fail-closed readings: a missing manifest, malformed JSON/shape, an
 *     unsupported version, a malformed digest or file name, a duplicate entry,
 *     an unreadable migrations directory and an unreadable file each fail;
 *   - vacuous refusals: an empty manifest or an empty migrations directory is
 *     red, never a vacuous pass;
 *   - the on-disk adapter reads the real repository layout (a tmp root with the
 *     `apps/saas/supabase` shape), and the live tree's committed manifest
 *     agrees with its committed migrations.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, test } from 'vitest';
import {
  checkMigrationManifest,
  checkMigrationManifestOnDisk,
  MANIFEST_PATH,
  MANIFEST_VERSION,
  MIGRATIONS_DIR,
  type MigrationManifestReport,
} from './check-migration-manifest.ts';
import { sha256HexSync } from '../lib/deterministic-tar.ts';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const encoder = new TextEncoder();

type FileSet = Record<string, string>;

const FILES: FileSet = {
  '20260101000000_first.sql': 'select 1;\n',
  '20260102000000_second.sql': 'select 2;\n',
};

interface SourcesOptions {
  /** Files that are listed but read back as unreadable. */
  unreadable?: readonly string[];
}

function digest(text: string): string {
  return sha256HexSync(encoder.encode(text));
}

function manifestDocument(files: FileSet): {
  version: number;
  migrations: Array<{ file: string; sha256: string }>;
} {
  return {
    version: MANIFEST_VERSION,
    migrations: Object.entries(files).map(([file, text]) => ({ file, sha256: digest(text) })),
  };
}

function sources(manifest: unknown, files: FileSet, options: SourcesOptions = {}) {
  const contents = new Map(Object.entries(files));
  const unreadable = new Set(options.unreadable ?? []);
  return {
    manifestText: typeof manifest === 'string' ? manifest : JSON.stringify(manifest),
    listMigrationFiles: () => [...contents.keys()].sort(),
    readMigrationFile: (file: string) => {
      const text = contents.get(file);
      if (text === undefined || unreadable.has(file)) return undefined;
      return encoder.encode(text);
    },
  };
}

function kinds(report: MigrationManifestReport): string[] {
  return report.violations.map((violation) => violation.kind);
}

/** The on-disk fixtures are one repository root each; remove them after each test. */
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function diskFixture(files: FileSet, manifest: unknown = manifestDocument(files)): string {
  const root = mkdtempSync(join(tmpdir(), 'oe-migration-manifest-'));
  roots.push(root);
  mkdirSync(join(root, MIGRATIONS_DIR), { recursive: true });
  for (const [file, text] of Object.entries(files)) {
    writeFileSync(join(root, MIGRATIONS_DIR, file), text);
  }
  mkdirSync(join(root, 'apps/saas/supabase'), { recursive: true });
  writeFileSync(
    join(root, MANIFEST_PATH),
    typeof manifest === 'string' ? manifest : JSON.stringify(manifest),
  );
  return root;
}

test('a manifest whose digests and file set agree reports no violations', () => {
  const report = checkMigrationManifest(sources(manifestDocument(FILES), FILES));
  expect(report.violations).toEqual([]);
  expect(report.declaredCount).toEqual(2);
  expect(report.diskCount).toEqual(2);
  expect(report.verifiedCount).toEqual(2);
});

test('a changed migration file is a digest mismatch, not a new truth', () => {
  const report = checkMigrationManifest(
    sources(manifestDocument(FILES), { ...FILES, '20260101000000_first.sql': 'select 999;\n' }),
  );
  expect(kinds(report)).toEqual(['digest-mismatch']);
  expect(report.violations[0]?.path).toEqual(join(MIGRATIONS_DIR, '20260101000000_first.sql'));
  expect(report.violations[0]?.detail).toContain('SHA-256 mismatch');
  expect(report.verifiedCount).toEqual(1);
});

test('a hand-edited manifest digest is the same mismatch in the other direction', () => {
  const manifest = manifestDocument(FILES);
  manifest.migrations[0]!.sha256 = 'a'.repeat(64);
  const report = checkMigrationManifest(sources(manifest, FILES));
  expect(kinds(report)).toEqual(['digest-mismatch']);
  expect(report.violations[0]?.detail).toContain('a'.repeat(64));
});

test('a migration file missing from the manifest is a one-way diff violation', () => {
  const report = checkMigrationManifest(
    sources(manifestDocument(FILES), {
      ...FILES,
      '20260103000000_undeclared.sql': 'select 3;\n',
    }),
  );
  expect(kinds(report)).toEqual(['file-not-declared']);
  expect(report.violations[0]?.path).toEqual(join(MIGRATIONS_DIR, '20260103000000_undeclared.sql'));
  expect(report.diskCount).toEqual(3);
});

test('a manifest entry whose migration file is gone is a one-way diff violation', () => {
  const manifest = manifestDocument({ ...FILES, '20260103000000_third.sql': 'select 3;\n' });
  const report = checkMigrationManifest(sources(manifest, { ...FILES }));
  expect(kinds(report)).toEqual(['declared-file-missing']);
  expect(report.violations[0]?.path).toEqual(join(MIGRATIONS_DIR, '20260103000000_third.sql'));
  expect(report.declaredCount).toEqual(3);
  expect(report.diskCount).toEqual(2);
});

test('a duplicate manifest entry is refused instead of counted twice', () => {
  const manifest = manifestDocument(FILES);
  manifest.migrations.push({ ...manifest.migrations[0]! });
  const report = checkMigrationManifest(sources(manifest, FILES));
  expect(kinds(report)).toEqual(['entry-duplicate']);
  expect(report.declaredCount).toEqual(2);
  expect(report.verifiedCount).toEqual(2);
});

test('a malformed digest or file name is refused before any comparison', () => {
  const report = checkMigrationManifest(
    sources(
      {
        version: MANIFEST_VERSION,
        migrations: [
          { file: 'not-a-migration.sql', sha256: 'b'.repeat(64) },
          { file: '20260101000000_first.sql', sha256: 'NOT-A-DIGEST' },
          { file: '20260102000000_second.sql', sha256: 'c'.repeat(64) },
        ],
      },
      FILES,
    ),
  );
  expect(kinds(report)).toEqual([
    'entry-malformed',
    'entry-malformed',
    'digest-mismatch',
    'file-not-declared',
  ]);
  expect(report.declaredCount).toEqual(1);
});

test('an unparseable manifest fails closed without a directory comparison', () => {
  const invalidJson = checkMigrationManifest(sources('{ not json', FILES));
  expect(kinds(invalidJson)).toEqual(['manifest-malformed']);
  expect(invalidJson.declaredCount).toEqual(0);
  expect(invalidJson.diskCount).toEqual(0);

  const wrongRoot = checkMigrationManifest(sources('[]', FILES));
  expect(kinds(wrongRoot)).toEqual(['manifest-malformed']);

  const wrongMigrations = checkMigrationManifest(
    sources({ version: MANIFEST_VERSION, migrations: {} }, FILES),
  );
  expect(kinds(wrongMigrations)).toEqual(['manifest-malformed']);
});

test('an unsupported manifest version fails closed instead of guessing', () => {
  const report = checkMigrationManifest(
    sources({ version: MANIFEST_VERSION + 1, migrations: [] }, FILES),
  );
  expect(kinds(report)).toEqual(['manifest-version']);
  expect(report.declaredCount).toEqual(0);
});

test('a missing or unreadable manifest and an unreadable directory fail closed', () => {
  const missing = checkMigrationManifest({
    ...sources(manifestDocument(FILES), FILES),
    manifestText: undefined,
  });
  expect(kinds(missing)).toEqual(['manifest-missing']);

  const unreadableDir = checkMigrationManifest({
    ...sources(manifestDocument(FILES), FILES),
    listMigrationFiles: () => undefined,
  });
  expect(kinds(unreadableDir)).toEqual(['migrations-dir-unreadable']);
});

test('an unreadable migration file is a violation, not a skip', () => {
  const report = checkMigrationManifest(
    sources(manifestDocument(FILES), FILES, { unreadable: ['20260102000000_second.sql'] }),
  );
  expect(kinds(report)).toEqual(['file-unreadable']);
  expect(report.verifiedCount).toEqual(1);
});

test('an empty manifest and an empty migrations directory refuse a vacuous pass', () => {
  const report = checkMigrationManifest(sources({ version: MANIFEST_VERSION, migrations: [] }, {}));
  expect(kinds(report)).toEqual(['vacuous', 'vacuous']);
  expect(report.declaredCount).toEqual(0);
  expect(report.diskCount).toEqual(0);
});

test('the on-disk adapter reads the real apps/saas/supabase layout and fails on drift', () => {
  const clean = diskFixture(FILES);
  expect(checkMigrationManifestOnDisk(clean).violations).toEqual([]);
  expect(checkMigrationManifestOnDisk(clean).verifiedCount).toEqual(2);

  writeFileSync(join(clean, MIGRATIONS_DIR, '20260101000000_first.sql'), 'select 999;\n');
  expect(kinds(checkMigrationManifestOnDisk(clean))).toEqual(['digest-mismatch']);

  const extra = diskFixture(FILES);
  writeFileSync(join(extra, MIGRATIONS_DIR, '20260103000000_undeclared.sql'), 'select 3;\n');
  expect(kinds(checkMigrationManifestOnDisk(extra))).toEqual(['file-not-declared']);

  const removed = diskFixture(FILES);
  rmSync(join(removed, MIGRATIONS_DIR, '20260102000000_second.sql'));
  expect(kinds(checkMigrationManifestOnDisk(removed))).toEqual(['declared-file-missing']);

  const missingManifest = diskFixture(FILES);
  rmSync(join(missingManifest, MANIFEST_PATH));
  expect(kinds(checkMigrationManifestOnDisk(missingManifest))).toEqual(['manifest-missing']);
});

test('the committed manifest agrees with the committed migrations', () => {
  const report = checkMigrationManifestOnDisk(repoRoot);
  expect(report.violations).toEqual([]);
  expect(report.diskCount).toBeGreaterThan(0);
  expect(report.declaredCount).toEqual(report.diskCount);
  expect(report.verifiedCount).toEqual(report.diskCount);
});
