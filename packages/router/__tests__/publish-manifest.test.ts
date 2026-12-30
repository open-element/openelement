import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { publicOutputDir, SPECULATION_HEADERS } from '../src/vite/internal/paths.ts';
import {
  checkPackagedPublicFiles,
  checkPublishOutput,
  finalizeStaticOutput,
  invalidatePublishOutput,
  PUBLISH_MANIFEST_VERSION,
  publicFileDigest,
  revokePreviousPublishOutput,
  writePublishOutput,
} from '../src/vite/internal/publish-manifest.ts';

vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return { ...fs, copyFileSync: vi.fn(fs.copyFileSync), readFileSync: vi.fn(fs.readFileSync) };
});

test('public output trims only trailing directory separators', () => {
  const path = 'root' + '/'.repeat(100_000) + 'dist';
  expect(publicOutputDir(path + '/\\/')).toBe(path + '-public');
  expect(publicOutputDir('dist')).toBe('dist-public');
});

let scratch: string;
let dist: string;

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'oe-publish-test-'));
  dist = join(scratch, 'dist');
  mkdirSync(dist);
  vi.clearAllMocks();
});

afterEach(() => rmSync(scratch, { recursive: true, force: true }));

test('staging and verification read opened files and attest the staged bytes', async () => {
  const bytes = Buffer.from([0, 17, 255]);
  writeFileSync(join(dist, 'payload.bin'), bytes);

  writePublishOutput(dist, ['payload.bin']);
  const { root, files } = checkPublishOutput(dist);
  expect(files.get('payload.bin')).toMatchObject({
    size: bytes.length,
    sha256: publicFileDigest(bytes),
  });
  expect(await readFile(join(root, 'payload.bin'))).toEqual(bytes);
  const readSources = vi.mocked(readFileSync).mock.calls.map(([source]) => source);
  expect(readSources.length).toBeGreaterThan(0);
  expect(readSources.every((source) => typeof source === 'number')).toBe(true);
  expect(copyFileSync).not.toHaveBeenCalled();

  writeFileSync(join(root, 'payload.bin'), Buffer.from([0, 17, 254]));
  expect(() => checkPublishOutput(dist)).toThrow('Run `oe build` first.');
});

test.each(['file', 'dir'] as const)(
  'a source %s symlink prevents sealing the replacement',
  async (kind) => {
    writeFileSync(join(dist, 'index.html'), 'previous snapshot');
    writePublishOutput(dist, ['index.html']);

    const outside = join(scratch, 'outside');
    mkdirSync(outside);
    const target = join(outside, 'payload.bin');
    writeFileSync(target, 'outside output');
    symlinkSync(kind === 'file' ? target : outside, join(dist, 'linked'), kind);
    const path = kind === 'file' ? 'linked' : 'linked/payload.bin';
    expect(() => writePublishOutput(dist, ['index.html', path])).toThrow(
      `Public output requires a canonical regular file at ${path}`,
    );
    expect(() => checkPublishOutput(dist)).toThrow('Run `oe build` first.');
    expect(await readFile(join(scratch, 'dist-public', 'index.html'), 'utf8')).toBe(
      'previous snapshot',
    );
    expect(readdirSync(scratch).some((name) => name.startsWith('dist-public-stage-'))).toBe(false);
  },
);

test('a manifest from another version fails closed and names the version', () => {
  // S5-08: the writer stamped `version: 1` but no reader checked it — the byte
  // comparison happened to reject other formats with the generic "differs"
  // diagnostic. The reader now refuses the stamp explicitly (fail closed), so
  // the version is load-bearing contract rather than inert metadata.
  writeFileSync(join(dist, 'index.html'), 'public');
  writePublishOutput(dist, ['index.html']);

  const manifestPath = join(dist, 'publish-manifest.json');
  const record = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    version: number;
    files: unknown;
  };
  expect(record.version, 'the writer stamps the version the reader verifies').toEqual(
    PUBLISH_MANIFEST_VERSION,
  );

  writeFileSync(manifestPath, JSON.stringify({ ...record, version: PUBLISH_MANIFEST_VERSION + 1 }));
  expect(() => checkPublishOutput(dist)).toThrow(
    expect.objectContaining({
      message: expect.stringContaining('Run `oe build` first.'),
      cause: expect.objectContaining({
        message: expect.stringContaining(`version ${PUBLISH_MANIFEST_VERSION}`),
      }),
    }),
  );
});

test.each([2, PUBLISH_MANIFEST_VERSION])(
  'ownerless records (version %i) cannot authorize publication or revocation',
  (version) => {
    writeFileSync(join(dist, 'index.html'), 'public');
    writePublishOutput(dist, ['index.html'], { invokingProject: scratch });
    const path = join(dist, 'publish-manifest.json');
    const { complete, files } = JSON.parse(readFileSync(path, 'utf8'));
    const bytes = JSON.stringify({ version, complete, files }, null, 2) + '\n';
    writeFileSync(path, bytes);
    expect(() => checkPublishOutput(dist)).toThrow('Cannot verify');
    revokePreviousPublishOutput(scratch);
    expect(readFileSync(path, 'utf8')).toBe(bytes);
  },
);

test('the previous output hint follows an equivalent checkout layout', () => {
  const project = join(scratch, 'app');
  const output = join(project, 'custom');
  mkdirSync(output, { recursive: true });
  writeFileSync(join(output, 'index.html'), 'public');
  writePublishOutput(output, ['index.html'], { invokingProject: project, rememberOutput: true });
  const original = readFileSync(join(output, 'publish-manifest.json'), 'utf8');

  const relocated = join(scratch, 'relocated');
  renameSync(project, relocated);
  const relocatedOutput = join(relocated, 'custom');
  expect(checkPublishOutput(relocatedOutput).files.has('index.html')).toBe(true);
  revokePreviousPublishOutput(relocated);
  expect(() => checkPublishOutput(relocatedOutput)).toThrow('Cannot verify');
  writePublishOutput(relocatedOutput, ['index.html'], {
    invokingProject: relocated,
    rememberOutput: true,
  });
  expect(readFileSync(join(relocatedOutput, 'publish-manifest.json'), 'utf8')).toBe(original);
});

test('a different project may publish a new generation at an older remembered output', () => {
  writeFileSync(join(dist, 'index.html'), 'public');
  writePublishOutput(dist, ['index.html'], { invokingProject: scratch, rememberOutput: true });
  const nextProject = join(scratch, 'next-project');
  mkdirSync(nextProject);
  writePublishOutput(dist, ['index.html'], { invokingProject: nextProject, rememberOutput: true });
  revokePreviousPublishOutput(scratch);
  expect(checkPublishOutput(dist).files.has('index.html')).toBe(true);
  revokePreviousPublishOutput(nextProject);
  expect(() => checkPublishOutput(dist)).toThrow('Cannot verify');
});

test('a non-JSON manifest fails closed instead of being read as an empty snapshot', () => {
  writeFileSync(join(dist, 'index.html'), 'public');
  writePublishOutput(dist, ['index.html']);
  const manifestPath = join(dist, 'publish-manifest.json');
  writeFileSync(manifestPath, 'not json');

  expect(() => checkPublishOutput(dist)).toThrow(
    expect.objectContaining({
      message: expect.stringContaining('Run `oe build` first.'),
      cause: expect.objectContaining({
        message: expect.stringContaining('Expected a JSON record'),
      }),
    }),
  );
});

test('a symlink cannot serve as the manifest even when its target contains the same bytes', () => {
  writeFileSync(join(dist, 'index.html'), 'public');
  writePublishOutput(dist, ['index.html']);
  const manifest = join(dist, 'publish-manifest.json');
  const moved = join(scratch, 'original-manifest.json');
  renameSync(manifest, moved);
  symlinkSync(moved, manifest, 'file');

  expect(() => checkPublishOutput(dist)).toThrow(
    expect.objectContaining({
      message: expect.stringContaining('Run `oe build` first.'),
      cause: expect.objectContaining({ message: 'Expected a regular manifest file' }),
    }),
  );
});

test('a symlink at the build root leaves its target manifest intact', async () => {
  const manifest = join(dist, 'publish-manifest.json');
  writeFileSync(manifest, 'existing target manifest');
  const alias = join(scratch, 'other-dist');
  symlinkSync(dist, alias, 'dir');

  expect(() => writePublishOutput(alias, [])).toThrow(`Expected a directory at ${alias}`);
  expect(await readFile(manifest, 'utf8')).toBe('existing target manifest');
});

test('the record carries the completeness stamp the consumer requires', () => {
  writeFileSync(join(dist, 'index.html'), 'public');
  writePublishOutput(dist, ['index.html']);

  const record = JSON.parse(readFileSync(join(dist, 'publish-manifest.json'), 'utf8')) as {
    version: number;
    complete: unknown;
  };
  // The writer's complete form is the only publishable state, and the version
  // is the format stamp the reader verifies before it trusts the stamp itself.
  expect(record.version).toEqual(PUBLISH_MANIFEST_VERSION);
  expect(record.complete).toEqual(true);
  expect(() => checkPublishOutput(dist)).not.toThrow();
});

test('the record carries the build-time corsOriginConfigured boolean', () => {
  writeFileSync(join(dist, 'index.html'), 'public');
  writePublishOutput(dist, ['index.html'], { corsOriginConfigured: true });
  const manifestPath = join(dist, 'publish-manifest.json');
  const record = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    corsOriginConfigured?: unknown;
  };
  expect(record.corsOriginConfigured).toEqual(true);
  expect(checkPublishOutput(dist).corsOriginConfigured).toEqual(true);

  writePublishOutput(dist, ['index.html'], { corsOriginConfigured: false });
  const updated = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    corsOriginConfigured?: unknown;
  };
  expect(updated.corsOriginConfigured).toEqual(false);
  expect(checkPublishOutput(dist).corsOriginConfigured).toEqual(false);
});

test('legacy manifests without corsOriginConfigured still verify and report it as absent', () => {
  writeFileSync(join(dist, 'index.html'), 'public');
  writePublishOutput(dist, ['index.html'], { corsOriginConfigured: false });
  const manifestPath = join(dist, 'publish-manifest.json');
  const record = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
  delete record['corsOriginConfigured'];
  writeFileSync(manifestPath, `${JSON.stringify(record, null, 2)}\n`);

  const verified = checkPublishOutput(dist);
  expect(verified.files.has('index.html')).toBe(true);
  expect(verified.corsOriginConfigured).toBeUndefined();
});

test('a non-boolean corsOriginConfigured flag fails closed', () => {
  writeFileSync(join(dist, 'index.html'), 'public');
  writePublishOutput(dist, ['index.html']);
  const manifestPath = join(dist, 'publish-manifest.json');
  const record = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
  record['corsOriginConfigured'] = 'yes';
  writeFileSync(manifestPath, `${JSON.stringify(record, null, 2)}\n`);

  expect(() => checkPublishOutput(dist)).toThrow(
    expect.objectContaining({
      message: expect.stringContaining('Run `oe build` first.'),
      cause: expect.objectContaining({
        message: 'Invalid publish manifest corsOriginConfigured flag',
      }),
    }),
  );
});

test('S5-01: an intermediate record is refused by consumers and readable only by its extending producer', () => {
  // The Site pipeline's Router step stages the framework subset: the record
  // attests real staged bytes but the pipeline still has public producers to
  // run, so the snapshot must not be publishable.
  writeFileSync(join(dist, 'index.html'), 'framework snapshot');
  writePublishOutput(dist, ['index.html'], { complete: false });

  const rejected = expect(() => checkPublishOutput(dist)).toThrow(
    expect.objectContaining({
      message: expect.stringContaining('Run `oe build` first.'),
      cause: expect.objectContaining({
        message: expect.stringContaining('INTERMEDIATE snapshot'),
      }),
    }),
  );
  void rejected;
  // `oe publish --check` / `oe start` / host packaging all take the strict
  // form, so the intermediate snapshot is unpublished by contract, not by
  // convention.

  // The final producer is the one caller allowed to read the staged subset,
  // and even it verifies the record against the staged tree first.
  const staged = checkPublishOutput(dist, { allowIncomplete: true });
  expect([...staged.files.keys()]).toEqual(['index.html']);
  expect(() => checkPublishOutput(dist)).toThrow('Run `oe build` first.');

  // Tampering after staging is still refused for the extending producer.
  writeFileSync(join(staged.root, 'index.html'), 'tampered');
  expect(() => checkPublishOutput(dist, { allowIncomplete: true })).toThrow(
    expect.objectContaining({
      message: expect.stringContaining('Run `oe build` first.'),
      cause: expect.objectContaining({ message: 'Manifest differs from public output' }),
    }),
  );
});

test('S5-01: the final producer seals the complete record after extending the staged subset', () => {
  writeFileSync(join(dist, 'index.html'), 'framework snapshot');
  writeFileSync(join(dist, 'sitemap.xml'), '<urlset/>');
  writePublishOutput(dist, ['index.html'], { complete: false });

  const staged = checkPublishOutput(dist, { allowIncomplete: true });
  // The Site's final producer extends the verified framework subset with the
  // files its own phases emitted, then writes the ONE complete record.
  writePublishOutput(dist, [...staged.files.keys(), 'sitemap.xml']);

  const { files } = checkPublishOutput(dist);
  expect([...files.keys()]).toEqual(['index.html', 'sitemap.xml']);
});

test('S5-01: invalidation drops the admission record so a replaced snapshot cannot be published', () => {
  writeFileSync(join(dist, 'index.html'), 'previous build');
  writePublishOutput(dist, ['index.html']);
  expect(() => checkPublishOutput(dist)).not.toThrow();

  // What every production build does before Phase 1 rewrites dist: the
  // previous record stops verifying, so `oe publish --check` refuses a
  // snapshot the running (or failed) build is replacing.
  expect(invalidatePublishOutput(dist)).toEqual(true);
  expect(() => checkPublishOutput(dist)).toThrow('Run `oe build` first.');
  expect(existsSync(join(dist, 'publish-manifest.json'))).toEqual(false);

  // Invalidation does not remove the staged tree itself; it removes the
  // admission record that makes it publishable.
  expect(existsSync(join(scratch, 'dist-public', 'index.html'))).toEqual(true);

  // A first build (or a build whose output dir was wiped) has nothing to
  // invalidate and must not fail.
  expect(invalidatePublishOutput(join(scratch, 'never-built'))).toEqual(false);

  // The next finalize re-establishes exactly one publishable record.
  writePublishOutput(dist, ['index.html']);
  expect(() => checkPublishOutput(dist)).not.toThrow();
});

test('a record without the boolean completeness stamp fails closed', () => {
  writeFileSync(join(dist, 'index.html'), 'public');
  writePublishOutput(dist, ['index.html']);
  const manifestPath = join(dist, 'publish-manifest.json');
  const record = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
  delete record['complete'];
  writeFileSync(manifestPath, JSON.stringify(record));

  expect(() => checkPublishOutput(dist)).toThrow(
    expect.objectContaining({
      message: expect.stringContaining('Run `oe build` first.'),
      cause: expect.objectContaining({
        message: expect.stringContaining('boolean `complete` stamp'),
      }),
    }),
  );
});

test('Workers packaging preserves the public inventory and permits its empty host control file', () => {
  writeFileSync(join(dist, 'index.html'), 'public marker');
  writePublishOutput(dist, ['index.html']);
  const { root, files } = checkPublishOutput(dist);
  const packaged = join(scratch, 'public');
  mkdirSync(packaged);
  copyFileSync(join(root, 'index.html'), join(packaged, 'index.html'));
  writeFileSync(join(packaged, '_headers'), '');
  expect(() => checkPackagedPublicFiles(packaged, files, '_headers')).not.toThrow();
  writeFileSync(join(packaged, 'ordinary-host-note.txt'), 'unlisted marker');
  expect(() => checkPackagedPublicFiles(packaged, files, '_headers')).toThrow();
  rmSync(join(packaged, 'ordinary-host-note.txt'));
  writeFileSync(join(packaged, 'index.html'), 'edited marker');
  expect(() => checkPackagedPublicFiles(packaged, files, '_headers')).toThrow();
});

test('only a verified partial build may admit explicit additional files', () => {
  const page = join(dist, 'index.html');
  writeFileSync(page, 'initial');
  writePublishOutput(dist, ['index.html'], { complete: false });
  const produce = vi.fn(() => ['_headers']);
  expect(() => finalizeStaticOutput(dist, produce)).toThrow();
  expect(() => checkPublishOutput(dist)).toThrow();
  writePublishOutput(dist, ['index.html'], { complete: false });
  expect(() => finalizeStaticOutput(dist, () => ['../private'])).toThrow();
  writePublishOutput(dist, ['index.html'], { complete: false });
  writeFileSync(page, 'postprocessed');
  writeFileSync(join(dist, 'private'), 'excluded');
  const root = finalizeStaticOutput(dist, (files) => {
    writeFileSync(join(dist, '_headers'), files.get('index.html')!.cacheControl);
    return ['_headers'];
  });
  expect(readFileSync(join(root, 'index.html'), 'utf8')).toBe('postprocessed');
  expect(readFileSync(join(root, '_headers'), 'utf8')).toBe('no-cache');
  expect(existsSync(join(root, 'private'))).toBe(false);
  expect(() => finalizeStaticOutput(dist, produce)).toThrow();
  expect(produce).toHaveBeenCalledTimes(1);
  expect(checkPublishOutput(dist).root).toBe(root);
});

test('finalization preserves the recorded corsOriginConfigured flag', () => {
  writeFileSync(join(dist, 'index.html'), 'public');
  writePublishOutput(dist, ['index.html'], { complete: false, corsOriginConfigured: true });
  finalizeStaticOutput(dist, () => []);
  expect(checkPublishOutput(dist).corsOriginConfigured).toEqual(true);
});

function stageRules(headers = SPECULATION_HEADERS) {
  writeFileSync(join(dist, '_headers'), headers);
  writeFileSync(join(dist, 'speculation-rules.json'), '{}');
  writePublishOutput(dist, ['_headers', 'speculation-rules.json'], { complete: false });
}

function cacheRules(count: number) {
  return Array.from({ length: count }, (_, i) => `/asset-${i}\n  Cache-Control: no-cache\n`).join(
    '',
  );
}

test('Pages cache policies leave room for the two generated header rules', () => {
  stageRules();
  const root = finalizeStaticOutput(dist, () => {
    writeFileSync(join(dist, '_headers'), cacheRules(98));
    return ['_headers'];
  });
  expect(readFileSync(join(root, '_headers'), 'utf8')).toBe(cacheRules(98) + SPECULATION_HEADERS);
});

test.each([
  cacheRules(99),
  '/*\n  speculation-rules: "/other"\n',
  '/speculation-rules.json\n  Content-Type: text/plain\n',
])('rejects excess or conflicting Pages rules %#', (text) => {
  stageRules();
  expect(() =>
    finalizeStaticOutput(dist, () => {
      writeFileSync(join(dist, '_headers'), text);
      return ['_headers'];
    }),
  ).toThrow(/limit|Conflicting/);
  expect(() => checkPublishOutput(dist)).toThrow();
});

test.each([SPECULATION_HEADERS, cacheRules(1)])(
  'leaves unchanged host rules alone %#',
  (headers) => {
    stageRules(headers);
    const root = finalizeStaticOutput(dist, () => []);
    expect(readFileSync(join(root, '_headers'), 'utf8')).toBe(headers);
  },
);

test('rejects replacement of generated rules during finalization', () => {
  stageRules();
  expect(() =>
    finalizeStaticOutput(dist, () => {
      writeFileSync(join(dist, 'speculation-rules.json'), 'null');
      return [];
    }),
  ).toThrow(/rules changed/);
});

test('authored names resembling hashes stay revalidated through publication and packaging', () => {
  const path = 'client/assets/user-settings.js';
  mkdirSync(join(dist, 'client/assets'), { recursive: true });
  writeFileSync(join(dist, path), 'first');
  writePublishOutput(dist, [path], { complete: false, stable: new Set([path]) });
  const root = finalizeStaticOutput(dist, (files) => {
    expect(files.get(path)?.cacheControl).toBe('no-cache');
    return [];
  });
  const { files } = checkPublishOutput(dist);
  expect(files.get(path)?.cacheControl).toBe('no-cache');
  checkPackagedPublicFiles(root, files);
});
