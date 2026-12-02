/**
 * The Alpha18 byte-identity gate, extended by the wave-5 L1 and L2 lanes.
 *
 * The big-pass L1 lane split `claim-emission.ts`, `server-emission.ts` and
 * `generated-element/site.ts` into sibling modules. The wave-5 L1 lane split
 * the generated-leaf component/instance/emission/structure modules, the two
 * M02/M05 prototype modules, the generated-element emitter and the
 * component-package validator; the wave-5 L2 lane split
 * `semantic-core/server-component.ts`, `semantic-core/module-analysis.ts`,
 * `semantic-core/expression-lowering.ts` and
 * `component-package-build/build.ts` the same way. A structural split must be a
 * pure move: the emitted module text, source maps, placement records,
 * diagnostics, module facts, lowered expression text and staged package of a
 * representative corpus must not change by one byte.
 *
 * The corpus and its capture live in `semantic-ir.byte-identity-testlib.ts`
 * (the pre-wave-5 lanes and the wave-5 L1 families) and
 * `semantic-ir.byte-identity-wave5-testlib.ts` (the wave-5 L2 passes); this
 * suite merges both digest tables. The snapshot was captured at the L1 split
 * base commit (`76d62721e`) and re-anchored onto the wave-5 base commit
 * (`568a62367`), where every pre-existing case reproduced the same sha256, so a
 * green run was a byte-identical comparison for the whole split corpus.
 * Alpha18 subsequently changed the generated field selector and list update
 * code. The current snapshot preserves that intentional emitted output.
 *
 * Regeneration is a deliberate act for an intentional emitted-bytes change (a
 * feature, not a refactor); see the testlib header for the command. Regenerating
 * the snapshot to make a failing refactor green would defeat the gate, which is
 * why the write path is an explicit, documented switch rather than a fallback.
 */

import { readFile, writeFile } from 'node:fs/promises';
import { describe, expect, test } from 'vitest';
import {
  BYTE_IDENTITY_BASE_COMMIT,
  BYTE_IDENTITY_GOLDEN_PATH,
  CORPUS as L1_CORPUS,
  digestCorpus,
} from './semantic-ir.byte-identity-testlib.ts';
import { WAVE5_CORPUS, digestWave5Corpus } from './semantic-ir.byte-identity-wave5-testlib.ts';

/** The whole corpus: the L1 emitter lanes plus the wave-5 L2 passes. */
const CORPUS = [...L1_CORPUS, ...WAVE5_CORPUS];

/** The merged digest table both the write and the compare path use. */
function digestAll(): Record<string, Record<string, string>> {
  return { ...digestCorpus(), ...digestWave5Corpus() };
}

/** The captured snapshot shape (see the testlib header). */
interface ByteIdentityGolden {
  readonly version: 1;
  readonly baseCommit: string;
  readonly note: string;
  readonly cases: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

const WRITE_SNAPSHOT = process.env.OE_BYTE_IDENTITY_WRITE === '1';

describe('semantic-IR byte identity against the recorded snapshot', () => {
  test('the corpus covers every emitter lane the split touches', () => {
    // A corpus that silently shrank would keep the gate green while covering
    // nothing, so the lane mix is pinned here as data.
    const lanes = CORPUS.map((corpusCase) => corpusCase.lane);
    expect(lanes).toContain('leaf');
    expect(lanes).toContain('generated-element');
    expect(lanes).toContain('cross-module');
    // Wave-5 L1 families: the M02 IR builder, the M05 leaf-codegen prototype
    // and the ADR-0186 component-package validator.
    expect(lanes).toContain('prototype-ir');
    expect(lanes).toContain('prototype-leaf');
    expect(lanes).toContain('component-package');
    // Wave-5 L2: every split pass carries at least one captured case, and the
    // server-component lane carries a fail-closed refusal case too.
    expect(lanes).toContain('server-component');
    expect(lanes).toContain('module-analysis');
    expect(lanes).toContain('expression-lowering');
    expect(
      CORPUS.filter((corpusCase) => corpusCase.lane === 'server-component'),
      'the server-component lane must keep a refusal row',
    ).toHaveLength(2);
    // 27 pre-existing cases + the 7 wave-5 L2 cases; a corpus that silently
    // shrank would otherwise keep this gate green while covering nothing.
    expect(CORPUS.length).toBeGreaterThanOrEqual(34);
  });

  test.runIf(WRITE_SNAPSHOT)('captures the snapshot (explicit regeneration)', async () => {
    const snapshot: ByteIdentityGolden = {
      version: 1,
      baseCommit: BYTE_IDENTITY_BASE_COMMIT,
      note:
        'Emitted bytes captured at the L1 split base commit, re-anchored for the wave-5 L2 ' +
        'lane. Updated for the ADR-0183 field selector and keyed update work in Alpha18. ' +
        'Regenerate only for an intentional emitted-bytes change: ' +
        'OE_BYTE_IDENTITY_WRITE=1 vitest run --project compiler.',
      cases: digestAll(),
    };
    await writeFile(BYTE_IDENTITY_GOLDEN_PATH, `${JSON.stringify(snapshot, null, 2)}\n`);
  });

  test.skipIf(WRITE_SNAPSHOT)(
    'every emitted artifact is byte-identical to the recorded snapshot',
    async () => {
      const golden = JSON.parse(
        await readFile(BYTE_IDENTITY_GOLDEN_PATH, 'utf8'),
      ) as ByteIdentityGolden;
      expect(golden.baseCommit).toBe(BYTE_IDENTITY_BASE_COMMIT);
      expect(digestAll()).toEqual(golden.cases);
    },
  );
});
