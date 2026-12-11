/**
 * An emitted tracked value can call a shared module helper and retains the
 * helper’s authored import.
 */

import { expect, test } from 'vitest';
import { GENERATED_ELEMENT_IMPORT_CLASSIFIER } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';

test('a plain module import is classified as an ordinary value', () => {
  expect(GENERATED_ELEMENT_IMPORT_CLASSIFIER.classifyValue('react', 'useState')).toEqual('plain');
  expect(
    GENERATED_ELEMENT_IMPORT_CLASSIFIER.classifyValue(
      './chrome-strings.ts',
      'readingChromeStrings',
    ),
  ).toEqual('plain');
});

test('the lane factory specifiers keep their factory classification', () => {
  for (const specifier of ['@openelement/element', '@openelement/element/lifecycle']) {
    expect(GENERATED_ELEMENT_IMPORT_CLASSIFIER.classifySymbol(specifier, 'signal')).toEqual(
      'factory',
    );
    expect(GENERATED_ELEMENT_IMPORT_CLASSIFIER.classifySymbol(specifier, 'computed')).toEqual(
      'factory',
    );
    // The factory's RESULT is a signal, never a plain value.
    expect(GENERATED_ELEMENT_IMPORT_CLASSIFIER.classifyValue(specifier, 'signal')).toBeUndefined();
  }
  // A namespace/type import stays unclassified: the lane reads no member of it.
  expect(
    GENERATED_ELEMENT_IMPORT_CLASSIFIER.classifyValue('./page-contract.ts', null),
  ).toBeUndefined();
});
