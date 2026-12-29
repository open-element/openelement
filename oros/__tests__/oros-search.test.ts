import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';

const orosRoot = join(import.meta.dirname, '..');
const siteRoot = join(orosRoot, '..', 'oros-site');

test('lazy search keeps one visible trigger and restores focus to it', async () => {
  const [header, preference, site] = await Promise.all([
    readFile(join(siteRoot, 'header.js'), 'utf8'),
    readFile(join(siteRoot, 'public/preference.js'), 'utf8'),
    readFile(join(siteRoot, 'site.css'), 'utf8'),
  ]);

  // The persistent pill is a real toggle button from the first paint; the
  // native trigger is hidden only after the site script enhances it, so the
  // pill is never swapped out from under focus or a pointer press.
  expect(header).toContain('aria-haspopup="dialog"');
  expect(header).toContain('aria-expanded="false"');
  expect(header).toContain('data-search-lazy');
  expect(site).toContain(':root[data-search-enhanced] header pagefind-modal-trigger');
  expect(site).not.toContain('header:has(pagefind-modal-trigger:defined) .oe-search-lazy');
  expect(preference).toContain("root.dataset.searchEnhanced = ''");

  // Open/close state and the modal relationship are mirrored on the visible
  // pill; Pagefind only sees the hidden native trigger.
  expect(preference).toContain("lazy.setAttribute('aria-expanded', String(open))");
  expect(preference).toContain("lazy.setAttribute('aria-controls', dialog.id)");
  expect(preference).toContain('focusInvoker');
  expect(preference).toContain("modal.addEventListener('close', onDialogClose, true)");
  expect(preference).toContain('event.stopImmediatePropagation()');
  expect(preference).toContain("import('/pagefind/pagefind-component-ui.js')");
});

test('Oros theme keeps the Pagefind modal close button visible at every viewport', async () => {
  const shell = await readFile(join(orosRoot, 'src/theme/shell.css'), 'utf8');
  expect(shell).toContain('pagefind-modal dialog.pf-modal .pf-modal-header .pf-modal-close');
  expect(shell).toContain('display: flex !important;');
});
