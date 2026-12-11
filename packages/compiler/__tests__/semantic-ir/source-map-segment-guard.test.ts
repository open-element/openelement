/**
 * SourceMapSegmentBuilder segment guard — the one code a bad segment carries.
 *
 * Owner ruling 2026-12-05: the public error code `INVALID_SOURCE_SEGMENT` is
 * retained and must not be deleted without a separate owner decision. Its only
 * use site in every package's `src` directory is the throw in `add()`
 * (`semantic-core/source-map.ts`), and nothing pinned what that throw carries.
 *
 * `add()` refuses a segment whose line is not an integer >= 1 or whose column
 * is not an integer >= 0, and records nothing from it. The rejection is
 * asserted by the constant AND by the literal string: a constant compared with
 * itself cannot fail.
 */
import { describe, expect, test } from 'vitest';
import { eachMapping, TraceMap } from '@jridgewell/trace-mapping';
import { OpenElementError, ProgramErrorCode } from '@openelement/protocol/errors';
import {
  SourceMapSegmentBuilder,
  type EmissionSegment,
} from '../../src/internal/compiler/semantic-core/source-map.ts';

/** The smallest valid segment: generated (1, 0) maps to authored (1, 0). */
const VALID: EmissionSegment = {
  generatedLine: 1,
  generatedColumn: 0,
  sourceLine: 1,
  sourceColumn: 0,
};

/** `VALID` with one position replaced by the invalid value under test. */
function withPatch(patch: Partial<EmissionSegment>): EmissionSegment {
  return { ...VALID, ...patch };
}

// One invalid field per row; the other three stay valid, so each row isolates
// the one comparison that must refuse it.
const REJECTED: readonly (readonly [string, EmissionSegment])[] = [
  ['generatedLine: 0', withPatch({ generatedLine: 0 })],
  ['generatedLine: 1.5', withPatch({ generatedLine: 1.5 })],
  ['generatedColumn: -1', withPatch({ generatedColumn: -1 })],
  ['sourceLine: 0', withPatch({ sourceLine: 0 })],
  ['sourceColumn: NaN', withPatch({ sourceColumn: Number.NaN })],
];

/**
 * Assert that `add()` refuses `segment`, and return the error it raised so the
 * caller can read the code, phase and message off it.
 */
function rejection(
  builder: SourceMapSegmentBuilder,
  segment: EmissionSegment,
  label: string,
): OpenElementError {
  expect(() => builder.add(segment), `${label}: add() must reject`).toThrow(OpenElementError);
  // The matcher above cannot hand the error back; raise it once more to read it.
  let thrown: unknown;
  try {
    builder.add(segment);
  } catch (error) {
    thrown = error;
  }
  return thrown as OpenElementError;
}

describe('SourceMapSegmentBuilder.add() segment guard', () => {
  test('rejects a non-integer or out-of-range segment as INVALID_SOURCE_SEGMENT', () => {
    for (const [label, segment] of REJECTED) {
      const builder = new SourceMapSegmentBuilder();
      const error = rejection(builder, segment, label);

      expect(error, label).toBeInstanceOf(OpenElementError);
      expect(error.code, label).toBe(ProgramErrorCode.INVALID_SOURCE_SEGMENT);
      expect(error.code, label).toBe('OE_PROGRAM_INVALID_SOURCE_SEGMENT');
      expect(error.phase, label).toBe('build');
      expect(error.recoverable, label).toBe(false);
      expect(error.message, label).toContain('[compiled-program] invalid source segment');
      // The message quotes the segment; `JSON.stringify` drops a NaN field, so
      // the expected text is derived exactly the way the throw site derives it.
      expect(error.message, label).toContain(JSON.stringify(segment));
      // A refused segment is not recorded.
      expect(builder.size, label).toBe(0);
    }
  });

  test('accepts a valid segment and emits a Source Map v3 document', () => {
    const builder = new SourceMapSegmentBuilder();
    builder.add(VALID);
    expect(builder.size).toBe(1);

    const map = builder.build('m.ts', 'src');
    expect(map.version).toBe(3);
    // One segment at generated (1, 0) from source (1, 0): four zero deltas, and
    // a zero VLQ is `A`.
    expect(map.mappings).toBe('AAAA');
  });
});

test('named segments round-trip across lines with positive and negative offsets', () => {
  const builder = new SourceMapSegmentBuilder();
  const segments = [
    { generatedLine: 1, generatedColumn: 2, sourceLine: 2, sourceColumn: 6, name: 'alpha' },
    { generatedLine: 1, generatedColumn: 12, sourceLine: 1, sourceColumn: 6, name: 'beta' },
    { generatedLine: 3, generatedColumn: 4, sourceLine: 2, sourceColumn: 5, name: 'alpha' },
  ];
  for (const segment of segments) builder.add(segment);

  const map = builder.build('m.ts', 'const beta = 1;\nconst alpha = beta;');
  expect(map.names).toEqual(['alpha', 'beta']);
  const mappings: unknown[] = [];
  eachMapping(new TraceMap(map), (mapping) => mappings.push(mapping));
  expect(mappings).toEqual(
    segments.map(({ sourceLine, sourceColumn, ...generated }) => ({
      ...generated,
      source: 'm.ts',
      originalLine: sourceLine,
      originalColumn: sourceColumn,
    })),
  );
});
