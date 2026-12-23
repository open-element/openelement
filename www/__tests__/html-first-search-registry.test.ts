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

test('the registry lookup is a visible GET form that enhances in place', async () => {
  const url = new URL('../app/islands/open-registry-lookup.tsx', import.meta.url);
  const source = await readFile(url, 'utf8');
  // The no-JS contract lives in the SSR markup: a real action/method, a named
  // query field and no server-rendered `hidden` on the form.
  const form = /<form[\s\S]*?>/.exec(source)?.[0] ?? '';
  expect(form).toContain('action={props.action}');
  expect(form).toContain("method='get'");
  expect(form).not.toMatch(/\bhidden\b/);
  expect(source).toContain("name='q'");
  const compiled = compileGeneratedElementIfAdmitted(source, url.pathname, {
    site: { tag: 'open-registry-lookup' },
  });
  expect(compiled, 'open-registry-lookup must stay on the generated lane').not.toBeNull();
  expect(compiled!.code).toContain('name: "action"');
  expect(compiled!.code).toContain('name: "fallback"');
});

test('open-search is a native modal dialog, not a hand-rolled dialog div', async () => {
  const url = new URL('../app/islands/open-search.tsx', import.meta.url);
  const source = await readFile(url, 'utf8');
  expect(source).toContain('<dialog');
  expect(source).toContain("class='overlay'");
  expect(source).toContain('aria-label={props.dialogLabel}');
  expect(source).toContain('onCancel=');
  expect(source).toContain('closeSearchOnBackdrop');
  expect(source).toContain('autofocus');
  // Native modal dialog provides role=dialog/aria-modal and focus containment;
  // the manual ARIA mirror and the `hidden` overlay seed must be gone.
  expect(source).not.toContain("role='dialog'");
  expect(source).not.toContain('aria-modal');
  expect(source).not.toContain('hidden={true}');
  const compiled = compileGeneratedElementIfAdmitted(source, url.pathname, {
    site: { tag: 'open-search' },
  });
  expect(compiled, 'open-search must stay on the generated lane').not.toBeNull();
  expect(compiled!.code).toContain('addEventListener("cancel"');
});
