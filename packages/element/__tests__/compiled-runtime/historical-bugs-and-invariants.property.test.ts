/**
 * Phase 4 & Phase 5 — Element Runtime Property-Based & Bounded-Exhaustive Verification Suite
 *
 * Historical Bug Lineage (from git fix-mining):
 * - 08f52e497  -> Root cause: `TextDecoder('utf-8')` stripped leading `U+FEFF` BOM from hex-decoded marker payloads
 *              -> Invariant: `decodeUtf8Hex(encodeUtf8Hex(s)) === s` for all well-formed UTF-16 strings [Property tested]
 * - a9bc612aa / #1455
 *              -> Root cause: backward keyed-list placement re-inserted stationary entries on distant swaps (`O(N)` moves)
 *              -> Invariant: `reconcileEachEntries` preserves node `===` identity and performs `<= kept - |LIS|` moves [Exhaustively checked within bounds + Property tested]
 * - d443ff8b1 / a18a03029 / 40bf74734 / dc004113e / fb8bd2b50
 *              -> Root cause: partial disposal / throwing cleanups leaked signal subscriptions or ran range cleanups on plain disconnect
 *              -> Invariant: `LifetimeScope` leaves `0` live subscriptions, runs children FIFO & own cleanups LIFO, range cleanups iff `detach === true` [Property tested]
 * - fe5892c62 / 188ef2df8 / 56fb3356c / fbd34914c
 *              -> Root cause: control-char / HTML-entity scheme smuggling (`javascript&#58;`, `java\tscript:`) & raw `<`/`>`/`&`/`"`/`'`
 *              -> Invariant: `escapeHtml`/`escapeAttrValue` emit zero unescaped markup chars; `unsafeStreamFrameAttribute` blocks 100% of obfuscated executable schemes [Property tested]
 * - Alpha19    -> Zero-allocation `staticAttributeSeedMismatch` & `assertElementInHtmlNamespace` active-claim memoization
 *              -> Invariant: 100% exact parity with `liveStaticAttributeSeed` reference & uncached namespace walk [Property tested]
 */

import { beforeEach, describe, expect, test } from 'vitest';
import { OpenElementError } from '@openelement/protocol/errors';
import { unsafeStreamFrameAttribute } from '@openelement/protocol/stream-frame-policy';
import { FDocument, type FNode } from '../../../../benchmarks/micro/counting-dom.ts';
import {
  assertProperty,
  DEFAULT_PROPERTY_SEED,
  type Rng,
  shrinkArray,
  shrinkString,
} from '../../../../tests/lib/property.ts';
import { assertThrowsIncludes } from '../../../../tests/lib/vitest-asserts.ts';
import { escapeText } from '../../src/internal/compiled/escape-text.ts';
import { LifetimeScope } from '../../src/internal/compiled/lifetime-scope.ts';
import { bindSignalWrites } from '../../src/internal/compiled/runtime/bindings.ts';
import {
  asciiLower,
  assertElementInHtmlNamespace,
  beginClaimNamespacePass,
  type DeclaredStaticAttribute,
  endClaimNamespacePass,
  HTML_NAMESPACE,
  liveStaticAttributeSeed,
  staticAttributeSeedMismatch,
} from '../../src/internal/compiled/runtime/claim-invariants.ts';
import { entrySeedMismatch } from '../../src/internal/compiled/runtime/claim-markers.ts';
import {
  type EachReconcileEntryView,
  longestIncreasingStablePositions,
  reconcileEachEntries,
} from '../../src/internal/compiled/runtime/each-reconcile.ts';
import {
  encodeListKey,
  isCanonicalListKeyToken,
  LEAF_UNSUPPORTED_KEY,
  LIST_KEY_UNSUPPORTED,
  tryEncodeListKey,
} from '../../src/internal/compiled/runtime/list-key.ts';
import {
  entryKeyMarker,
  MARKERS,
  markerText,
  parseEachMarker,
  parseEntryKeyMarker,
  parseRangeMarker,
  parseSlotAnchorMarker,
  parseTextSlotMarker,
  parseWhenMarker,
  rangeMarker,
  slotAnchorMarker,
  textSlotMarker,
} from '../../src/internal/compiled/runtime/markers.ts';
import { runtimeProbe } from '../../src/internal/compiled/runtime/observability.ts';
import {
  decodeUtf8Hex,
  encodeUtf8Hex,
  isCanonicalUtf8Hex,
} from '../../src/internal/compiled/runtime/utf8-hex.ts';
import { assertSafeUrlAttribute } from '../../src/internal/compiled/runtime/values.ts';
import { escapeAttr, escapeAttrValue, escapeHtml } from '../../src/internal/core/html-escape.ts';
import { signal } from '../../src/internal/signal/preact-engine.ts';

beforeEach(() => {
  runtimeProbe.reset();
});

function exactLisLength(ordered: readonly number[]): number {
  const valid = ordered.filter((x) => x >= 0);
  if (valid.length === 0) return 0;
  const dp = new Int32Array(valid.length).fill(1);
  let best = 1;
  for (let i = 0; i < valid.length; i += 1) {
    for (let j = 0; j < i; j += 1) {
      if (valid[j]! < valid[i]! && dp[j]! + 1 > dp[i]!) dp[i] = dp[j]! + 1;
    }
    if (dp[i]! > best) best = dp[i]!;
  }
  return best;
}

describe('1. Keyed List Reconciliation — reconcileEachEntries property & exhaustive LIS proofs', () => {
  interface SimEntry extends EachReconcileEntryView {
    readonly key: string;
    readonly nodes: FNode[];
  }

  test('Property (seed=0x0e19a1fa, 150 multi-step sequences): node identity, target expansion parity, minimal LIS moves, and clean clear', () => {
    type Op =
      | { readonly kind: 'fresh' | 'replaceAll'; readonly keys: string[] }
      | { readonly kind: 'insert'; readonly index: number; readonly key: string }
      | { readonly kind: 'delete'; readonly index: number }
      | { readonly kind: 'reverse' | 'clear' }
      | { readonly kind: 'swap'; readonly a: number; readonly b: number }
      | { readonly kind: 'dup'; readonly key: string };

    const keyPool = 'k0|k1|k2|k3|k4|k5|k6|k7|k8|k9'.split('|');
    const opKinds = 'fresh|insert|delete|reverse|swap|dup|replaceAll|clear'.split('|') as Array<
      Op['kind']
    >;
    const genOp = (rng: Rng): Op => {
      const tag = rng.pick(opKinds);
      if (tag === 'fresh' || tag === 'replaceAll') {
        return {
          kind: tag,
          keys: rng.array((r) => `${tag}_${r.pick(keyPool)}_${r.int(0, 9)}`, 1, 8),
        };
      }
      if (tag === 'insert')
        return { kind: 'insert', index: rng.int(0, 10), key: `ins_${rng.int(0, 20)}` };
      if (tag === 'delete') return { kind: 'delete', index: rng.int(0, 10) };
      if (tag === 'swap') return { kind: 'swap', a: rng.int(0, 10), b: rng.int(0, 10) };
      if (tag === 'dup') return { kind: 'dup', key: rng.pick(keyPool) };
      return { kind: tag };
    };

    assertProperty<{ readonly arity: number; readonly ops: Op[] }>({
      name: 'reconcileEachEntries multi-step state machine',
      seed: DEFAULT_PROPERTY_SEED,
      runs: 150,
      generate: (rng) => ({
        arity: rng.pick([1, 2, 3]),
        ops: [
          { kind: 'fresh', keys: rng.array((r) => r.pick(keyPool), 2, 7) },
          ...rng.array(genOp, 5, 10),
          { kind: 'clear' },
        ],
      }),
      shrink: (spec) => [...shrinkArray(spec.ops)].map((ops) => ({ arity: spec.arity, ops })),
      check: ({ arity, ops }) => {
        const doc = new FDocument();
        const parent = doc.createElement('ul');
        const beforeAnchor = doc.createElement('header');
        const headAnchor = doc.createComment('oe:each');
        const tailAnchor = doc.createComment('oe:/each');
        const afterAnchor = doc.createElement('footer');
        for (const anchor of [beforeAnchor, headAnchor, tailAnchor, afterAnchor]) {
          parent.appendChild(anchor);
        }

        const nodeToEntry = new Map<FNode, SimEntry>();
        const movedKeptEntries = new Set<SimEntry>();
        let attachedNodeMoves = 0;
        const origInsertBefore = parent.insertBefore.bind(parent);
        parent.insertBefore = (node: FNode, ref: FNode | null): FNode => {
          if (node.parentNode === parent && node !== ref) {
            attachedNodeMoves += 1;
            const ownerEntry = nodeToEntry.get(node);
            if (ownerEntry !== undefined) movedKeptEntries.add(ownerEntry);
          }
          return origInsertBefore(node, ref);
        };

        let nextUid = 1;
        const makeEntry = (key: string): SimEntry => {
          const el = doc.createElement('li');
          el.setAttribute('data-uid', String(nextUid++));
          const nodes: FNode[] =
            arity === 1
              ? [el]
              : arity === 2
                ? [doc.createComment(`oe:k:${key}`), el]
                : [doc.createComment(`oe:k:${key}`), el, doc.createTextNode(key)];
          const entry: SimEntry = { key, nodes };
          for (const n of nodes) nodeToEntry.set(n, entry);
          return entry;
        };

        let currentKeys: string[] = [];
        let previous: SimEntry[] = [];

        for (const op of ops) {
          let targetKeys = currentKeys.slice();
          if (op.kind === 'fresh' || op.kind === 'replaceAll') targetKeys = op.keys.slice();
          else if (op.kind === 'insert') {
            targetKeys.splice(
              targetKeys.length === 0 ? 0 : op.index % (targetKeys.length + 1),
              0,
              op.key,
            );
          } else if (op.kind === 'delete' && targetKeys.length > 0) {
            targetKeys.splice(op.index % targetKeys.length, 1);
          } else if (op.kind === 'reverse') targetKeys.reverse();
          else if (op.kind === 'swap' && targetKeys.length >= 2) {
            const i = op.a % targetKeys.length;
            const j = op.b % targetKeys.length;
            [targetKeys[i], targetKeys[j]] = [targetKeys[j]!, targetKeys[i]!];
          } else if (op.kind === 'dup') targetKeys.push(op.key, op.key);
          else if (op.kind === 'clear') targetKeys = [];

          const used = new Set<SimEntry>();
          const oldIndexMap = new Map<SimEntry, number>();
          previous.forEach((entry, idx) => oldIndexMap.set(entry, idx));

          const nextEntries: SimEntry[] = [];
          const orderedOldPositions: number[] = [];
          let keptCount = 0;
          for (const key of targetKeys) {
            const found = previous.find((cand) => cand.key === key && !used.has(cand));
            if (found !== undefined) {
              used.add(found);
              nextEntries.push(found);
              orderedOldPositions.push(oldIndexMap.get(found)!);
              keptCount += 1;
            } else {
              nextEntries.push(makeEntry(key));
              orderedOldPositions.push(-1);
            }
          }
          for (const old of previous) {
            if (!used.has(old)) for (const n of old.nodes) n.parentNode?.removeChild(n);
          }

          const survivingRefs = nextEntries
            .filter((e) => used.has(e))
            .map((e) => ({ entry: e, snapshotNodes: [...e.nodes] }));

          movedKeptEntries.clear();
          attachedNodeMoves = 0;
          reconcileEachEntries(
            nextEntries,
            parent as unknown as Node,
            tailAnchor as unknown as Node,
            previous,
          );

          const expectedChildren: FNode[] = [
            beforeAnchor,
            headAnchor,
            ...nextEntries.flatMap((e) => e.nodes),
            tailAnchor,
            afterAnchor,
          ];
          expect(parent.childNodes.length).toBe(expectedChildren.length);
          for (let i = 0; i < expectedChildren.length; i += 1) {
            expect(parent.childNodes[i]).toBe(expectedChildren[i]);
          }
          for (const { entry, snapshotNodes } of survivingRefs) {
            for (let i = 0; i < snapshotNodes.length; i += 1) {
              expect(entry.nodes[i]).toBe(snapshotNodes[i]);
            }
          }

          const maxEntryMoves = keptCount - exactLisLength(orderedOldPositions);
          expect(movedKeptEntries.size).toBeLessThanOrEqual(maxEntryMoves);
          expect(attachedNodeMoves).toBeLessThanOrEqual(maxEntryMoves * arity);
          if (targetKeys.length === 0) {
            expect(parent.childNodes).toEqual([beforeAnchor, headAnchor, tailAnchor, afterAnchor]);
          }

          currentKeys = targetKeys;
          previous = nextEntries;
        }
      },
    });
  });

  test('Bounded Exhaustive Proof (6! = 720 permutations): longestIncreasingStablePositions is maximal & strictly increasing and reconcileEachEntries moves at most 6 - |LIS| entries', () => {
    const permutations: number[][] = [];
    const permute = (acc: number[], usedMask: number): void => {
      if (acc.length === 6) {
        permutations.push(acc);
        return;
      }
      for (let i = 0; i < 6; i += 1) {
        if ((usedMask & (1 << i)) === 0) permute([...acc, i], usedMask | (1 << i));
      }
    };
    permute([], 0);
    expect(permutations.length).toBe(720);

    for (const perm of permutations) {
      let oracleMaxLen = 0;
      let oracleBestOldMask = 0;
      for (let mask = 1; mask < 64; mask += 1) {
        let prevVal = -1;
        let count = 0;
        let increasing = true;
        for (let pos = 0; pos < 6; pos += 1) {
          const oldIdx = perm[pos]!;
          if ((mask & (1 << oldIdx)) !== 0) {
            if (oldIdx <= prevVal) {
              increasing = false;
              break;
            }
            prevVal = oldIdx;
            count += 1;
          }
        }
        if (increasing && count >= oracleMaxLen) {
          oracleMaxLen = count;
          oracleBestOldMask = mask;
        }
      }

      const stable = longestIncreasingStablePositions(perm);
      const chosenIndices: number[] = [];
      for (let idx = 0; idx < 6; idx += 1) if (stable[idx] === 1) chosenIndices.push(idx);
      expect(chosenIndices.length).toBe(oracleMaxLen);
      for (let k = 1; k < chosenIndices.length; k += 1) {
        expect(perm[chosenIndices[k]!]).toBeGreaterThan(perm[chosenIndices[k - 1]!]!);
      }

      const doc = new FDocument();
      const parent = doc.createElement('ul');
      const tail = doc.createComment('oe:/each');
      parent.appendChild(tail);
      const entries: EachReconcileEntryView[] = [];
      for (let i = 0; i < 6; i += 1) {
        const el = doc.createElement('li');
        parent.insertBefore(el, tail);
        entries.push({ nodes: [el] });
      }
      const movedNodes = new Set<FNode>();
      Object.defineProperty(parent, 'moveBefore', {
        value(node: FNode, ref: FNode | null) {
          movedNodes.add(node);
          parent.insertBefore(node, ref);
        },
      });
      const next = perm.map((oldIdx) => entries[oldIdx]!);
      doc.resetCounts();
      reconcileEachEntries(next, parent as unknown as Node, tail as unknown as Node, entries);

      expect(doc.counts.insertions).toBeLessThanOrEqual(6 - oracleMaxLen);
      expect(movedNodes.size).toBe(6 - oracleMaxLen);
      expect(parent.childNodes).toEqual([...next.flatMap((e) => e.nodes), tail]);
      for (let oldIdx = 0; oldIdx < 6; oldIdx += 1) {
        const node = entries[oldIdx]!.nodes[0] as FNode;
        expect(movedNodes.has(node)).toBe((oracleBestOldMask & (1 << oldIdx)) === 0);
      }
    }
  });
});

describe('2. Bounded Exhaustive Proof — entrySeedMismatch S1 / S2 / S3 completeness (600 pairs)', () => {
  test('exhaustively verifies all 15 wire lists (len 0..3 over {s:61, s:62}) x 40 client lists (len 0..3 over {s:61, s:62, null}) = 600 pairs', () => {
    const enumerate = <T>(alphabet: readonly T[], maxLen: number): T[][] => {
      const result: T[][] = [[]];
      for (let len = 1; len <= maxLen; len += 1) {
        for (const prefix of result.filter((a) => a.length === len - 1)) {
          for (const sym of alphabet) result.push([...prefix, sym]);
        }
      }
      return result;
    };
    const wireUniverse = enumerate(['s:61', 's:62'] as const, 3);
    const clientUniverse = enumerate(['s:61', 's:62', null] as const, 3);
    expect(wireUniverse.length).toBe(15);
    expect(clientUniverse.length).toBe(40);
    const countOf = <T>(arr: readonly T[], item: T): number =>
      arr.reduce((acc, cur) => acc + (cur === item ? 1 : 0), 0);

    let totalChecked = 0;
    for (const wire of wireUniverse) {
      for (const client of clientUniverse) {
        totalChecked += 1;
        const verdict = entrySeedMismatch(wire, client);
        const hasNull = client.some((c) => c === null);
        const multisetSubset =
          countOf(wire, 's:61') <= countOf(client, 's:61') &&
          countOf(wire, 's:62') <= countOf(client, 's:62');
        expect(verdict === null).toBe(!hasNull && multisetSubset);

        if (hasNull) {
          expect(verdict).toBe('client entry key is not a supported primitive');
        } else if (!multisetSubset) {
          const seen = new Set<string>();
          let expectedReason: string | null = null;
          for (const token of wire) {
            if (seen.has(token)) continue;
            seen.add(token);
            const wCount = countOf(wire, token);
            const cCount = countOf(client, token);
            if (cCount === 0) {
              expectedReason = 'server entry key has no client item';
              break;
            }
            if (wCount > cCount) {
              expectedReason = `server entry key ${token} occurs ${wCount} times, client has ${cCount}`;
              break;
            }
          }
          expect(verdict).toBe(expectedReason);
        }
      }
    }
    expect(totalChecked).toBe(600);
  });
});

describe('3. List Key Codec, UTF-8 Hex & Marker Vocabulary Non-Ambiguity', () => {
  test('Property (seed=0x08f52e49, 300 runs): encodeListKey injectivity, HTML comment safety, U+FEFF UTF-8 round-trip, and unsupported-key rejection', () => {
    const seenByToken = new Map<string, string | number | boolean>();
    const specialStrings =
      '\x01\ufeff\x01\ufeffhello\x01-->\x01--!>\x01<!--\x01</script>\x01\u0000\x01🚀🧪\x01e\u0301'.split(
        '\x01',
      );
    const special: readonly (string | number | boolean)[] = [
      ...specialStrings,
      0,
      -0,
      1,
      -1,
      Number.MAX_SAFE_INTEGER,
      Number.MIN_SAFE_INTEGER,
      Number.MIN_VALUE,
      -Number.MIN_VALUE,
      Number.MAX_VALUE,
      3.141592653589793,
      1e25,
      1e-9,
      true,
      false,
    ];

    assertProperty<string | number | boolean>({
      name: 'encodeListKey injectivity + utf8Hex identity + comment safety',
      seed: 0x08f5_2e49,
      runs: 300,
      generate: (rng, run) => {
        if (run < special.length) return special[run]!;
        const kind = rng.int(0, 3);
        if (kind === 0) return rng.ascii(24);
        if (kind === 1) return rng.unicodeWithEdgeCases(24);
        if (kind === 2)
          return rng.bool() ? rng.int(-1_000_000, 1_000_000) : (rng.next() - 0.5) * 1e6;
        return rng.bool();
      },
      shrink: (val) => (typeof val === 'string' ? shrinkString(val) : []),
      check: (value) => {
        const token = encodeListKey(value);
        expect(tryEncodeListKey(value)).toBe(token);
        expect(isCanonicalListKeyToken(token)).toBe(true);
        expect(token.includes('--')).toBe(false);
        expect(/[<>&"']/.test(token)).toBe(false);

        const marker = markerText(entryKeyMarker(token));
        expect(marker.includes('--')).toBe(false);
        expect(/[<>&"']/.test(marker)).toBe(false);
        expect(parseEntryKeyMarker(marker)).toEqual({ token });

        const norm = value === 0 ? 0 : value;
        if (seenByToken.has(token)) expect(Object.is(seenByToken.get(token), norm)).toBe(true);
        else seenByToken.set(token, norm);

        if (typeof value === 'string') {
          const hex = encodeUtf8Hex(value);
          expect(token).toBe(`s:${hex}`);
          expect(isCanonicalUtf8Hex(hex)).toBe(true);
          expect(decodeUtf8Hex(hex)).toBe(value);
        }
      },
    });

    expect(encodeListKey(0)).toBe('n:0');
    expect(encodeListKey(-0)).toBe('n:0');
    expect(isCanonicalListKeyToken('n:-0')).toBe(false);

    for (const bad of [
      '\uD800',
      '\uDFFF',
      'a\uD800b',
      'pair\uDC00\uD800',
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      Symbol('k'),
      {},
      [],
      () => {},
      null,
      undefined,
      1n,
    ] as const) {
      expect(tryEncodeListKey(bad)).toBeNull();
      const err = assertThrowsIncludes(() => encodeListKey(bad), OpenElementError);
      expect((err as OpenElementError).code).toBe(LEAF_UNSUPPORTED_KEY);
    }
  });

  test('Property (seed=0xa2f702f8, 150 runs): pairwise disjointness across all 6 marker families (when, each, k, t, r, s)', () => {
    type FamilyId = 'when' | 'each' | 'key' | 'text' | 'range' | 'slot';
    const parsers: Record<FamilyId, (text: string) => unknown> = {
      when: parseWhenMarker,
      each: parseEachMarker,
      key: parseEntryKeyMarker,
      text: parseTextSlotMarker,
      range: parseRangeMarker,
      slot: parseSlotAnchorMarker,
    };
    const familyIds = Object.keys(parsers) as FamilyId[];

    assertProperty({
      name: 'marker family pairwise disjointness & comment safety',
      seed: 0xa2f7_02f8,
      runs: 150,
      generate: (rng) => ({
        ordinal: rng.pick([0, 1, rng.int(2, 9999), Number.MAX_SAFE_INTEGER]),
        end: rng.bool(),
        slotName: rng.unicodeWithEdgeCases(16),
        keySample: rng.bool(0.1)
          ? null
          : encodeListKey(rng.bool(0.6) ? rng.unicodeWithEdgeCases(16) : rng.int(-5000, 5000)),
      }),
      check: ({ ordinal, end, slotName, keySample }) => {
        const emitted: Record<FamilyId, string> = {
          when: markerText(end ? MARKERS.whenEnd : MARKERS.when),
          each: markerText(end ? MARKERS.eachEnd : MARKERS.each),
          key: markerText(entryKeyMarker(keySample)),
          text: markerText(textSlotMarker(ordinal, end)),
          range: markerText(rangeMarker(ordinal, end)),
          slot: markerText(slotAnchorMarker(ordinal, slotName, end)),
        };

        for (const sourceFamily of familyIds) {
          const raw = emitted[sourceFamily];
          expect(raw.includes('--')).toBe(false);
          expect(/[<>&"']/.test(raw)).toBe(false);
          expect(parsers[sourceFamily](raw)).not.toBeNull();
          for (const targetFamily of familyIds) {
            if (targetFamily !== sourceFamily) expect(parsers[targetFamily](raw)).toBeNull();
          }
        }
        expect(parseTextSlotMarker(emitted.text)).toEqual({ ordinal, end });
        expect(parseRangeMarker(emitted.range)).toEqual({ ordinal, end });
        expect(parseSlotAnchorMarker(emitted.slot)).toEqual({ ordinal, end, name: slotName });
        expect(parseEntryKeyMarker(emitted.key)).toEqual({
          token: keySample ?? LIST_KEY_UNSUPPORTED,
        });
      },
    });
  });
});

describe('4. staticAttributeSeedMismatch & assertElementInHtmlNamespace Equivalence', () => {
  function referenceStaticAttributeSeedMismatch(
    el: Element,
    declared: readonly DeclaredStaticAttribute[],
    dynamicNames: readonly string[],
  ): string | null {
    const live = liveStaticAttributeSeed(el, dynamicNames);
    if (live.length !== declared.length) {
      return `static attribute seed count is ${live.length}, declared ${declared.length}`;
    }
    for (let i = 0; i < declared.length; i += 1) {
      const expected = declared[i]!;
      const expectedName = asciiLower(expected.name);
      const actual = live[i]!;
      if (actual.name !== expectedName) {
        return `static attribute ${expectedName} is out of order (found ${actual.name})`;
      }
      if (actual.value !== expected.value) {
        return `static attribute ${expectedName} has value ${JSON.stringify(actual.value)}, declared ${JSON.stringify(expected.value)}`;
      }
    }
    return null;
  }

  function makeAttrElement(attrs: ReadonlyArray<{ name: string; value: string }>): Element {
    return {
      nodeType: 1,
      namespaceURI: HTML_NAMESPACE,
      localName: 'div',
      parentNode: null,
      attributes: {
        get length() {
          return attrs.length;
        },
        item: (index: number) => attrs[index] ?? null,
      },
    } as unknown as Element;
  }

  test('dynamic names fold only ASCII letters on both sides of the comparison', () => {
    const el = makeAttrElement([
      { name: 'DATA-Row', value: '1' },
      { name: 'data-Ä', value: 'keep' },
      { name: 'data-id', value: '2' },
      { name: 'data-ids', value: '3' },
    ]);
    const dynamic = ['data-rOW', 'data-ä', 'DATA-ID'];
    const expected = [
      { name: 'data-Ä', value: 'keep' },
      { name: 'data-ids', value: '3' },
    ];
    expect(liveStaticAttributeSeed(el, dynamic)).toEqual(expected);
    expect(staticAttributeSeedMismatch(el, expected, dynamic)).toBeNull();
    expect(staticAttributeSeedMismatch(el, expected.slice(1), dynamic)).toBe(
      'static attribute seed count is 2, declared 1',
    );
  });

  test('Property (seed=0x735749b1, 220 runs): zero-alloc staticAttributeSeedMismatch agrees 100% with liveStaticAttributeSeed reference', () => {
    const staticPool = 'id|class|data-Mixed|aria-Label|role|tabIndex|hidden'.split('|');
    const dynPool = 'title|data-Dyn|disabled|aria-Expanded|value'.split('|');

    assertProperty({
      name: 'staticAttributeSeedMismatch === referenceStaticAttributeSeedMismatch',
      seed: 0x7357_49b1,
      runs: 220,
      generate: (rng) => {
        const chosenStatic = staticPool.slice(0, rng.int(0, 6)).map((name) => ({
          name: rng.bool(0.3) ? name.toUpperCase() : name,
          value: rng.pick(['', 'v', 'a"b&c', '0', rng.unicodeWithEdgeCases(8)]),
        }));
        const chosenDyn = dynPool
          .slice(0, rng.int(0, 4))
          .map((n) => (rng.bool(0.4) ? n.toUpperCase() : n));
        const liveAttrs = chosenStatic.map((a) => ({
          name: rng.bool(0.5) ? a.name.toLowerCase() : a.name,
          value: a.value,
        }));
        for (const dyn of chosenDyn) {
          if (rng.bool(0.75)) {
            liveAttrs.splice(rng.int(0, liveAttrs.length), 0, {
              name: rng.bool(0.5) ? dyn.toLowerCase() : dyn,
              value: rng.ascii(6),
            });
          }
        }
        const mutation = rng.pick(['none', 'missing', 'extra', 'reorder', 'wrongValue'] as const);
        if (mutation === 'missing' && liveAttrs.length > 0) {
          liveAttrs.splice(rng.int(0, liveAttrs.length - 1), 1);
        } else if (mutation === 'extra') {
          liveAttrs.push({ name: 'data-extra-unexpected', value: 'x' });
        } else if (mutation === 'reorder' && liveAttrs.length >= 2) {
          const i = rng.int(0, liveAttrs.length - 1);
          const j = (i + 1) % liveAttrs.length;
          [liveAttrs[i], liveAttrs[j]] = [liveAttrs[j]!, liveAttrs[i]!];
        } else if (mutation === 'wrongValue' && liveAttrs.length > 0) {
          const idx = rng.int(0, liveAttrs.length - 1);
          liveAttrs[idx] = { name: liveAttrs[idx]!.name, value: `${liveAttrs[idx]!.value}_mut` };
        }
        return { liveAttrs, declared: chosenStatic, dynamicNames: chosenDyn };
      },
      check: ({ liveAttrs, declared, dynamicNames }) => {
        const el = makeAttrElement(liveAttrs);
        expect(staticAttributeSeedMismatch(el, declared, dynamicNames)).toBe(
          referenceStaticAttributeSeedMismatch(el, declared, dynamicNames),
        );
      },
    });
  });

  test('Property (seed=0x98517d51, 100 runs): assertElementInHtmlNamespace active-pass memoization agrees 100% with uncached ancestor walk', () => {
    const checkOk = (node: unknown): boolean => {
      try {
        assertElementInHtmlNamespace(node as Node, '/probe');
        return true;
      } catch {
        return false;
      }
    };
    assertProperty({
      name: 'assertElementInHtmlNamespace cached vs uncached parity',
      seed: 0x9851_7d51,
      runs: 100,
      generate: (rng) =>
        Array.from({ length: rng.int(1, 6) }, () =>
          rng.bool(0.85) ? HTML_NAMESPACE : 'http://www.w3.org/2000/svg',
        ),
      check: (namespaces) => {
        const chain: Array<Record<string, unknown>> = [];
        for (let i = 0; i < namespaces.length; i += 1) {
          chain.push({
            nodeType: 1,
            namespaceURI: namespaces[i]!,
            localName: `el-${i}`,
            parentNode: i === 0 ? null : chain[i - 1]!,
          });
        }
        const uncached = chain.map(checkOk);
        beginClaimNamespacePass();
        try {
          for (let i = 0; i < chain.length; i += 1) expect(checkOk(chain[i])).toBe(uncached[i]);
          for (let i = chain.length - 1; i >= 0; i -= 1)
            expect(checkOk(chain[i])).toBe(uncached[i]);
        } finally {
          endClaimNamespacePass();
        }
      },
    });
  });
});

describe('5. State-Machine Property Test — LifetimeScope & Signals Disposal / Zero Retention', () => {
  test('Property (seed=0xd443ff8b, 120 runs): 0 leaked signal subscriptions, children FIFO, own cleanups LIFO, range cleanups iff detach, and idempotent re-dispose', () => {
    const cmdKinds = 'child|subscribe|writeSignal|cleanup|rangeCleanup|abortRead|dispose'.split(
      '|',
    );
    type Cmd = {
      readonly kind: string;
      readonly target: number;
      readonly sigIdx: number;
      readonly flag: boolean;
    };

    assertProperty<{ readonly cmds: Cmd[]; readonly rootDetach: boolean }>({
      name: 'LifetimeScope + bindSignalWrites state machine',
      seed: 0xd443_ff8b,
      runs: 120,
      generate: (rng) => ({
        cmds: rng.array(
          (r): Cmd => {
            const kind = r.pick(cmdKinds);
            return {
              kind,
              target: kind === 'dispose' ? r.int(1, 8) : r.int(0, 8),
              sigIdx: r.int(0, 2),
              flag: kind === 'dispose' ? r.bool() : r.bool(0.2),
            };
          },
          16,
          32,
        ),
        rootDetach: rng.bool(),
      }),
      shrink: (spec) =>
        [...shrinkArray(spec.cmds)].map((cmds) => ({ cmds, rootDetach: spec.rootDetach })),
      check: ({ cmds, rootDetach }) => {
        interface ScopeModel {
          readonly id: number;
          readonly scope: LifetimeScope;
          readonly parent: ScopeModel | null;
          readonly children: ScopeModel[];
          readonly cleanups: number[];
          readonly rangeCleanups: number[];
          disposed: boolean;
          detachedOnDispose: boolean;
        }
        const probeStart = runtimeProbe.snapshot();
        const signals = [signal(0), signal(0), signal(0)];
        const rootScope = new LifetimeScope();
        const makeModel = (
          id: number,
          scope: LifetimeScope,
          parent: ScopeModel | null,
        ): ScopeModel => ({
          id,
          scope,
          parent,
          children: [],
          cleanups: [],
          rangeCleanups: [],
          disposed: false,
          detachedOnDispose: false,
        });
        const models: ScopeModel[] = [makeModel(0, rootScope, null)];
        const executionLog: string[] = [];
        const expectedLog: string[] = [];
        let nextCid = 1;
        let postDisposeSignalFires = 0;

        const modelDispose = (m: ScopeModel, detach: boolean): void => {
          if (m.disposed) return;
          m.disposed = true;
          m.detachedOnDispose = detach;
          for (const c of m.children.splice(0)) modelDispose(c, detach);
          for (let i = m.cleanups.length - 1; i >= 0; i -= 1) {
            expectedLog.push(`own:${m.id}:${m.cleanups[i]!}`);
          }
          m.cleanups.length = 0;
          if (detach) {
            for (let i = m.rangeCleanups.length - 1; i >= 0; i -= 1) {
              expectedLog.push(`range:${m.id}:${m.rangeCleanups[i]!}`);
            }
          }
          m.rangeCleanups.length = 0;
          if (m.parent) {
            const idx = m.parent.children.indexOf(m);
            if (idx >= 0) m.parent.children.splice(idx, 1);
          }
        };

        for (const cmd of cmds) {
          const target = models[cmd.target % models.length]!;
          if (cmd.kind === 'child') {
            if (target.disposed) {
              const err = assertThrowsIncludes(() => target.scope.child(), OpenElementError);
              expect((err as OpenElementError).code).toBe('OE_KERNEL_DISPOSED');
            } else {
              const childModel = makeModel(models.length, target.scope.child(), target);
              target.children.push(childModel);
              models.push(childModel);
            }
          } else if (cmd.kind === 'subscribe') {
            bindSignalWrites(target.scope, signals[cmd.sigIdx]!, `s${cmd.sigIdx}`, () => {
              if (target.disposed) postDisposeSignalFires += 1;
            });
          } else if (cmd.kind === 'writeSignal') {
            signals[cmd.sigIdx]!.value += 1;
          } else if (cmd.kind === 'cleanup' || cmd.kind === 'rangeCleanup') {
            const isRange = cmd.kind === 'rangeCleanup';
            const cid = nextCid++;
            const label = `${isRange ? 'range' : 'own'}:${target.id}:${cid}`;
            const fn = (): void => {
              executionLog.push(label);
              if (cmd.flag) throw new Error(`boom:${label}`);
            };
            if (target.disposed) {
              if (!isRange || target.detachedOnDispose) expectedLog.push(label);
              try {
                if (isRange) target.scope.addRangeCleanup(fn);
                else target.scope.add(fn);
              } catch {
                // Expected immediate throw on disposed scope
              }
            } else if (isRange) {
              target.rangeCleanups.push(cid);
              target.scope.addRangeCleanup(fn);
            } else {
              target.cleanups.push(cid);
              target.scope.add(fn);
            }
          } else if (cmd.kind === 'abortRead') {
            expect(target.scope.signal.aborted).toBe(target.disposed);
          } else {
            modelDispose(target, cmd.flag);
            try {
              target.scope.dispose(cmd.flag);
            } catch (err) {
              expect((err as Error).message).toMatch(/^boom:/);
            }
            expect(target.scope.disposed).toBe(true);
          }
        }

        modelDispose(models[0]!, rootDetach);
        try {
          rootScope.dispose(rootDetach);
        } catch (err) {
          expect((err as Error).message).toMatch(/^boom:/);
        }
        const logLen = executionLog.length;
        rootScope.dispose(true);
        rootScope.dispose(false);
        expect(executionLog.length).toBe(logLen);
        for (const sig of signals) sig.value += 10;
        expect(postDisposeSignalFires).toBe(0);
        expect(executionLog).toEqual(expectedLog);

        const probeEnd = runtimeProbe.snapshot();
        expect(probeEnd.subscriptions - probeStart.subscriptions).toBe(
          probeEnd.unsubscribed - probeStart.unsubscribed,
        );
      },
    });
  });
});

describe('6. HTML / Attribute / Stream-Frame Security Escaping Properties', () => {
  test('Property (seed=0xfe5892c6, 300 hostile strings): escapeHtml, escapeAttr, escapeAttrValue & escapeText leave 0 unescaped delimiters and round-trip losslessly', () => {
    assertProperty<string>({
      name: 'HTML and attribute escaping totality & lossless round-trip',
      seed: 0xfe58_92c6,
      runs: 300,
      generate: (rng) => rng.unicodeWithEdgeCases(40),
      shrink: shrinkString,
      check: (raw) => {
        const html = escapeHtml(raw);
        expect(escapeAttr(raw)).toBe(html);
        expect(escapeAttrValue(raw)).toBe(html);
        expect(/[<>&"']/.test(html.replace(/&(?:amp|lt|gt|quot|#39);/g, ''))).toBe(false);
        const unescaped = html
          .replaceAll('&#39;', "'")
          .replaceAll('&quot;', '"')
          .replaceAll('&gt;', '>')
          .replaceAll('&lt;', '<')
          .replaceAll('&amp;', '&');
        expect(unescaped).toBe(raw);
        if (!/[<>&"']/.test(raw)) expect(html).toBe(raw);
        expect(/[<>&]/.test(escapeText(raw).replace(/&(?:amp|lt|gt);/g, ''))).toBe(false);
      },
    });
  });

  test('Property (seed=0x188ef2df, 300 obfuscated URLs): unsafeStreamFrameAttribute & assertSafeUrlAttribute block 100% of obfuscated executable/data schemes and admit safe URLs', () => {
    const urlAttrs = 'href|src|action|formaction|xlink:href|HREF|SrC'.split('|');
    const unsafeSchemes = ['javascript', 'vbscript', 'data'];
    const unsafeBodies = [
      'alert(1)',
      'text/html,<script>alert(1)</script>',
      'image/png;base64,iVBORw0KGgo=',
      '//newline%0aalert(1)',
    ];
    const controlNoise = ['', '\t', '\n', '\r', '\f', ' ', '\u0000', '\u0001', '\u001f'];
    const colonForms = [':', '&colon;', '&#58;', '&#0000058;', '&#x3a;', '&#X3A;'];

    const obfuscateChar = (rng: Rng, ch: string): string => {
      const mode = rng.int(0, 4);
      const code = ch.charCodeAt(0);
      if (mode === 0) return ch.toUpperCase();
      if (mode === 1) return ch.toLowerCase();
      if (mode === 2) return `&#${code};`;
      return mode === 3 ? `&#x${code.toString(16)};` : `&#X${code.toString(16).toUpperCase()};`;
    };

    assertProperty({
      name: 'unsafeStreamFrameAttribute blocks 100% of entity/control-obfuscated schemes',
      seed: 0x188e_f2df,
      runs: 300,
      generate: (rng) => {
        const attr = rng.pick(urlAttrs);
        let payload = rng.pick(controlNoise);
        for (const ch of rng.pick(unsafeSchemes)) {
          payload += obfuscateChar(rng, ch);
          if (rng.bool(0.35)) {
            payload += rng.pick([...controlNoise, '&Tab;', '&NewLine;', '&#9;', '&#x0a;']);
          }
        }
        payload += rng.pick(colonForms) + rng.pick(unsafeBodies);
        return { attr, payload };
      },
      check: ({ attr, payload }) => {
        expect(unsafeStreamFrameAttribute(attr, payload)).toBe(true);
        const err = assertThrowsIncludes(
          () => assertSafeUrlAttribute(attr, payload),
          OpenElementError,
        );
        expect((err as OpenElementError).code).toBe('OE_UNSAFE_URL_SINK');
      },
    });

    const safeUrls =
      '/|/docs/javascript:intro|./assets/logo.png|../page?redirect=javascript:void(0)|?next=data:text/html,hi|#javascript:alert(1)|https://openelement.org/guide?x=1&y=2|http://localhost:3000/api/items|mailto:security@openelement.org'.split(
        '|',
      );
    for (const attr of urlAttrs) {
      for (const safe of safeUrls) {
        expect(unsafeStreamFrameAttribute(attr, safe)).toBe(false);
        expect(() => assertSafeUrlAttribute(attr, safe)).not.toThrow();
      }
    }
    for (const badAttr of 'onclick|ONLOAD|data-oe-light|DATA-OE-SEED|srcdoc|SRCDOC'.split('|')) {
      expect(unsafeStreamFrameAttribute(badAttr, '/safe')).toBe(true);
    }
  });
});
