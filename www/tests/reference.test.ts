import { expect, test } from 'vitest';
import { trimEdges } from '../reference.ts';
import { allErrorCodes, codesByFamily, ERROR_DETAILS, ERROR_FAMILIES } from '../error-codes.ts';
import { errorGuide } from '../error-guide.ts';

test('trimEdges matches the edge-trim regex while staying linear on long runs', () => {
  for (const value of ['', '-', '--', '--a--', 'a-b', '-a-', 'a---', '---a', 'a--b--c']) {
    expect(trimEdges(value, '-'), value).toBe(value.replace(/^-+|-+$/g, ''));
  }
  // A quadratic backtracking trim stalls on a long run followed by a
  // nonmatching character; a linear scan handles both cases in milliseconds.
  const longHyphenRun = 'a' + '-'.repeat(200_000) + 'b';
  expect(trimEdges(longHyphenRun, '-')).toBe(longHyphenRun);
  const longWhitespace = ' '.repeat(200_000) + 'word' + ' '.repeat(200_000);
  expect(trimEdges(longWhitespace, ' ')).toBe('word');
  expect(trimEdges('-'.repeat(200_000) + 'word' + '-'.repeat(200_000), '-')).toBe('word');
});

test('the error guide is single-sourced and anchors every documented code', () => {
  const codes = allErrorCodes();
  expect(codes.length).toBeGreaterThan(250);
  for (const code of [
    'OEC9043',
    'OEC9050',
    'OEC9051',
    'OEC9052',
    'OEC9053',
    'OEC9054',
    'OEC9055',
    'OEC9056',
    'OEC9057',
    'OEC9058',
    'OE-ROUTE-006',
    'OE-MIGRATE-001',
    'OE-MIGRATE-002',
    'OE_MIGRATE_SIDECAR_INVALID',
    'OE_CSRF_INVALID_ALLOWED_ORIGIN',
    'OE_FORM_UNCOMPILED',
    'OE_SSG_CSP_META_UNSUPPORTED',
    'OE_COMPONENT_PACKAGE_BUILD_TAG_REQUIRED',
  ]) {
    expect(codes, code).toContain(code);
  }
  for (const code of Object.keys(ERROR_DETAILS)) {
    expect(codes, `detail key ${code}`).toContain(code);
  }
  const grouped = codesByFamily(codes);
  expect(grouped.reduce((total, group) => total + group.codes.length, 0)).toBe(codes.length);
  expect(grouped.map((group) => group.family.id).sort()).toEqual(
    ERROR_FAMILIES.map((family) => family.id).sort(),
  );
  for (const lang of ['en', 'zh']) {
    const view = errorGuide(lang);
    expect(view.outline).toHaveLength(ERROR_FAMILIES.length);
    for (const code of codes) {
      expect(view.html, `${lang} ${code} anchor`).toContain(`id="${code}"`);
      expect(view.html, `${lang} ${code} link`).toContain(`href="#${code}"`);
    }
    for (const family of ERROR_FAMILIES) {
      expect(view.html, `${lang} ${family.id}`).toContain(`id="errors-family-${family.id}"`);
    }
  }
  const en = errorGuide('en').html;
  const zh = errorGuide('zh').html;
  expect(en).toContain('Before');
  expect(en).toContain('After');
  expect(zh).toContain('修复前');
  expect(zh).toContain('修复后');
  expect(en.length).toBeLessThan(200_000);
  expect(zh.length).toBeLessThan(200_000);
});
