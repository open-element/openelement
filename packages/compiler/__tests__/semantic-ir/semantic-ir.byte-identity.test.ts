/**
 * The Alpha18 big-pass byte-identity gate (L1, extended by the wave-5 L1 lane).
 *
 * The L1 lane splits `claim-emission.ts`, `server-emission.ts` and
 * `generated-element/site.ts` into sibling modules; the wave-5 L1 lane splits
 * the generated-leaf component/instance/emission/structure modules, the two
 * M02/M05 prototype modules, the generated-element emitter and the
 * component-package validator. A structural split must be a pure move: the
 * emitted module text, source maps, placement records and diagnostic records of
 * a representative corpus must not change by one byte.
 *
 * The corpus and its capture live in `semantic-ir.byte-identity-testlib.ts`;
 * this suite is the gate. The snapshot in `semantic-ir.byte-identity-golden.json`
 * was captured at the L1 base commit (`76d62721e`) and re-anchored onto the
 * wave-5 base commit (`568a62367`), so a green run is literally "BASE bytes,
 * branch bytes, identical" for every wave-5 case too.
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
  CORPUS,
  digestCorpus,
} from './semantic-ir.byte-identity-testlib.ts';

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
    // Wave-5 families: the M02 IR builder, the M05 leaf-codegen prototype and
    // the ADR-0186 component-package validator.
    expect(lanes).toContain('prototype-ir');
    expect(lanes).toContain('prototype-leaf');
    expect(lanes).toContain('component-package');
    expect(CORPUS.length).toBeGreaterThanOrEqual(27);
  });

  test.runIf(WRITE_SNAPSHOT)('captures the BASE snapshot (explicit regeneration)', async () => {
    const snapshot: ByteIdentityGolden = {
      version: 1,
      baseCommit: BYTE_IDENTITY_BASE_COMMIT,
      note:
        'Emitted bytes captured at the L1 split base commit. Regenerate only for an ' +
        'intentional emitted-bytes change: OE_BYTE_IDENTITY_WRITE=1 vitest run --project compiler.',
      cases: digestCorpus(),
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
      expect(digestCorpus()).toEqual(golden.cases);
    },
  );
});
