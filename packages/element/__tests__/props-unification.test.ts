import { expect, test } from 'vitest';
import { isDangerousKey } from '../src/internal/core/security.ts';

const DANGEROUS = ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf'];

test('isDangerousKey covers the prototype-pollution key set', () => {
  for (const key of DANGEROUS) {
    expect(isDangerousKey(key), `expected ${key} to be dangerous`).toEqual(true);
  }
  expect(isDangerousKey('class')).toEqual(false);
  expect(isDangerousKey('onclick')).toEqual(false);
});
