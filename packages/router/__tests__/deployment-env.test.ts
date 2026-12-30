import { expect, test } from 'vitest';
import { parseDeploymentEnv } from '../src/cli/deployment-env.ts';

test('unset env keeps the plain same-origin policy with no warnings', () => {
  expect(parseDeploymentEnv({})).toEqual({ env: { trustProxy: false }, warnings: [] });
});

test('empty values are treated exactly like unset (no policy, no warning)', () => {
  expect(
    parseDeploymentEnv({
      OPEN_ELEMENT_PUBLIC_ORIGIN: '',
      OPEN_ELEMENT_TRUST_PROXY: '',
    }),
  ).toEqual({ env: { trustProxy: false }, warnings: [] });
});

test('OPEN_ELEMENT_TRUST_PROXY=1 enables proxy trust exactly as before', () => {
  expect(parseDeploymentEnv({ OPEN_ELEMENT_TRUST_PROXY: '1' })).toEqual({
    env: { trustProxy: true },
    warnings: [],
  });
});

test('explicit "0" is accepted vocabulary and only warns for unrecognized spellings', () => {
  expect(parseDeploymentEnv({ OPEN_ELEMENT_TRUST_PROXY: '0' })).toEqual({
    env: { trustProxy: false },
    warnings: [],
  });
  const misspelled = parseDeploymentEnv({ OPEN_ELEMENT_TRUST_PROXY: 'true' });
  // Policy is unchanged: the value was silently ignored before, and it still is.
  expect(misspelled.env).toEqual({ trustProxy: false });
  expect(misspelled.warnings).toHaveLength(1);
  expect(misspelled.warnings[0]).toContain('OPEN_ELEMENT_TRUST_PROXY="true" is ignored');
});

test('a valid absolute origin is passed through with no warning', () => {
  expect(parseDeploymentEnv({ OPEN_ELEMENT_PUBLIC_ORIGIN: 'https://crm.example.com' })).toEqual({
    env: { publicOrigin: 'https://crm.example.com', trustProxy: false },
    warnings: [],
  });
});

test('an invalid origin is rejected with a warning instead of used verbatim', () => {
  for (const invalid of [
    'crm.example.com',
    'https://crm.example.com/app',
    'https://crm.example.com?q=1',
    'https://crm.example.com#frag',
    'https://user:pass@crm.example.com',
  ]) {
    const parsed = parseDeploymentEnv({ OPEN_ELEMENT_PUBLIC_ORIGIN: invalid });
    expect(parsed.env, invalid).toEqual({ trustProxy: false });
    expect(parsed.warnings, invalid).toHaveLength(1);
    expect(parsed.warnings[0], invalid).toContain('is not a bare http(s) origin');
  }
});

test('a trailing slash canonicalizes to the bare origin', () => {
  expect(parseDeploymentEnv({ OPEN_ELEMENT_PUBLIC_ORIGIN: 'https://crm.example.com/' })).toEqual({
    env: { publicOrigin: 'https://crm.example.com', trustProxy: false },
    warnings: [],
  });
});

test('both knobs together keep the explicit origin and the proxy declaration', () => {
  expect(
    parseDeploymentEnv({
      OPEN_ELEMENT_PUBLIC_ORIGIN: 'http://127.0.0.1:4327',
      OPEN_ELEMENT_TRUST_PROXY: '1',
    }),
  ).toEqual({
    env: { publicOrigin: 'http://127.0.0.1:4327', trustProxy: true },
    warnings: [],
  });
});
