/** ADR-0207 §3: `useFormInternals()` public export and fail-closed runtime stand-in. */
import { expect, test } from 'vitest';
import { OpenElementError } from '../src/internal/core/errors.ts';
import { FACADE_JSX_OUTSIDE_COMPILER_CODE } from '@openelement/protocol/errors';
import { useFormInternals } from '../src/index.ts';
import type { JSX } from '../src/jsx-runtime.ts';

test('useFormInternals is exported from the author API and fails closed outside the compiler', () => {
  let caught: unknown;
  try {
    useFormInternals();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(OpenElementError);
  expect((caught as OpenElementError).code).toBe(FACADE_JSX_OUTSIDE_COMPILER_CODE);
  expect((caught as OpenElementError).message).toContain('useFormInternals');
});

test('JSX typing admits the native DSD root template attributes', () => {
  const props: JSX.IntrinsicElements['template'] = {
    shadowrootmode: 'open',
    shadowrootdelegatesfocus: true,
    shadowrootclonable: true,
    shadowrootserializable: true,
  };
  expect(props.shadowrootmode).toBe('open');
});
