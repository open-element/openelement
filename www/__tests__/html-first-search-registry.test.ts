import { expect, test } from 'vitest';
import { compileGeneratedElementIfAdmitted } from '@openelement/compiler';
import { readFile } from 'node:fs/promises';
import {
  REGISTRY_QUERY_PARAM,
  registryQueryFromSearch,
} from '../app/site-ui/open-registry-lookup-controller.ts';

test('the lookup query parameter is read from a GET location search', () => {
  expect(REGISTRY_QUERY_PARAM).toBe('q');
  expect(registryQueryFromSearch('?q=definePage')).toBe('definePage');
  expect(registryQueryFromSearch('?q=%20OEC9000%20&x=1')).toBe('OEC9000');
  expect(registryQueryFromSearch('?x=1')).toBe('');
  expect(registryQueryFromSearch('')).toBe('');
});

test('open-registry-lookup stays on the generated-element lane', async () => {
  const url = new URL('../app/islands/open-registry-lookup.tsx', import.meta.url);
  const source = await readFile(url, 'utf8');
  const compiled = compileGeneratedElementIfAdmitted(source, url.pathname, {
    site: { tag: 'open-registry-lookup' },
  });
  expect(compiled, 'open-registry-lookup must stay on the generated lane').not.toBeNull();
});
