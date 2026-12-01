/**
 * The Alpha18 big-pass byte-identity gate (L1) and the wave-5 L2 extension.
 *
 * The L1 lane splits `claim-emission.ts`, `server-emission.ts` and
 * `generated-element/site.ts` into sibling modules. The wave-5 L2 lane splits
 * `semantic-core/server-component.ts`, `semantic-core/module-analysis.ts`,
 * `semantic-core/expression-lowering.ts` and
 * `component-package-build/build.ts` the same way. A structural split must be
 * a pure move: the emitted module text, source maps, placement records,
 * diagnostics, module facts, lowered expression text and staged package of a
 * representative corpus must not change by one byte.
 *
 * The corpus and its capture live in `semantic-ir.byte-identity-testlib.ts`
 * (L1 lanes) and `semantic-ir.byte-identity-wave5-testlib.ts` (the four wave-5
 * L2 passes); this suite is the gate. The snapshot in
 * `semantic-ir.byte-identity-golden.json` was captured at the wave-5 L2 base
 * commit (`568a62367`; the L1 lanes were captured at `76d62721e` and are
 * byte-equal at both commits), so a green run is literally "BASE bytes, branch
 * bytes, identical".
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

describe('semantic-IR byte identity against BASE 568a62367', () => {
  test('the corpus covers every emitter lane the split touches', () => {
    // A corpus that silently shrank would keep the gate green while covering
    // nothing, so the lane mix is pinned here as data.
    const lanes = CORPUS.map((corpusCase) => corpusCase.lane);
    expect(lanes).toContain('leaf');
    expect(lanes).toContain('generated-element');
    expect(lanes).toContain('cross-module');
    // Wave-5 L2: every split pass carries at least one captured case, and the
    // server-component lane carries a fail-closed refusal case too.
    expect(lanes).toContain('server-component');
    expect(lanes).toContain('module-analysis');
    expect(lanes).toContain('expression-lowering');
    expect(lanes).toContain('component-package');
    expect(
      CORPUS.filter((corpusCase) => corpusCase.lane === 'server-component'),
      'the server-component lane must keep a refusal row',
    ).toHaveLength(2);
    expect(CORPUS.length).toBeGreaterThanOrEqual(17);
  });

  test.runIf(WRITE_SNAPSHOT)('captures the BASE snapshot (explicit regeneration)', async () => {
    const snapshot: ByteIdentityGolden = {
      version: 1,
      baseCommit: BYTE_IDENTITY_BASE_COMMIT,
      note:
        'Emitted bytes captured at the L1 split base commit, re-anchored for the wave-5 L2 ' +
        'lane. Regenerate only for an intentional emitted-bytes change: ' +
        'OE_BYTE_IDENTITY_WRITE=1 vitest run --project compiler.',
      cases: digestAll(),
    };
    await writeFile(BYTE_IDENTITY_GOLDEN_PATH, `${JSON.stringify(snapshot, null, 2)}\n`);
  });

  test.skipIf(WRITE_SNAPSHOT)(
    'every emitted artifact is byte-identical to the BASE snapshot',
    async () => {
      const golden = JSON.parse(
        await readFile(BYTE_IDENTITY_GOLDEN_PATH, 'utf8'),
      ) as ByteIdentityGolden;
      expect(golden.baseCommit).toBe(BYTE_IDENTITY_BASE_COMMIT);
      expect(digestAll()).toEqual(golden.cases);
    },
  );
});
