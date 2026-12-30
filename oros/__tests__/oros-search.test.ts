import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';

const orosRoot = join(import.meta.dirname, '..');
const siteRoot = join(orosRoot, '..', 'oros-site');

test('lazy search keeps one visible trigger and restores focus to it', async () => {
  const [header, preference, siteUi, site] = await Promise.all([
    readFile(join(siteRoot, 'header.js'), 'utf8'),
    readFile(join(siteRoot, 'public/preference.js'), 'utf8'),
    readFile(join(siteRoot, 'public/site-ui.js'), 'utf8'),
    readFile(join(siteRoot, 'site.css'), 'utf8'),
  ]);

  // The persistent pill is a real toggle button from the first paint; the
  // native trigger is hidden only after the site script enhances it, so the
  // pill is never swapped out from under focus or a pointer press.
  expect(header).toContain('aria-haspopup="dialog"');
  expect(header).toContain('aria-expanded="false"');
  expect(header).toContain('data-search-lazy');
  expect(header).toContain('role="alert" data-search-alert');
  expect(header).toContain('<template id="search-help">');
  expect(site).toContain(':root[data-search-enhanced] header pagefind-modal-trigger');
  expect(site).toContain('.oe-search-lazy[data-search-failed]');
  expect(site).toContain('border-color: var(--destructive);');
  expect(site).not.toContain('header:has(pagefind-modal-trigger:defined) .oe-search-lazy');
  expect(preference).toContain("meta.content = preference ?? 'light dark'");
  // Search wiring belongs to the deferred interaction script; the synchronous
  // head preference script only performs the first-frame theme sync.
  expect(preference).not.toContain('DOMContentLoaded');
  expect(preference).not.toContain('addEventListener');
  expect(preference).not.toContain('search');
  expect(siteUi).toContain("root.dataset.searchEnhanced = ''");
  expect(siteUi).toContain("meta.content = preference ?? 'light dark'");
  expect(siteUi).toContain("lazy.setAttribute('aria-expanded', 'false')");
  expect(siteUi).toContain('delete lazy.dataset.searchFailed');
  expect(siteUi).toContain("lazy.dataset.searchFailed = ''");
  expect(siteUi).toContain('[data-search-alert]');
  expect(siteUi).toContain('new MutationObserver');
  expect(siteUi).toContain('injectHelp();');
  expect(siteUi).toContain('syncExpanded(dialog?.open ?? false)');
  expect(siteUi).toContain('event.stopImmediatePropagation()');
  expect(siteUi).toContain('event.isComposing || event.keyCode === 229');
  expect(siteUi).toContain("event.key === 'Escape' || event.code === 'Escape'");
  expect(siteUi).toMatch(/modal\.addEventListener\(\s*'cancel'/);
  expect(siteUi).toContain("document.addEventListener('keydown', cancel, true)");
  expect(siteUi).toContain("document.addEventListener('pointerdown', cancel, true)");
  expect(siteUi).toContain("document.addEventListener('click', cancel, true)");

  // Open/close state and the modal relationship are mirrored on the visible
  // pill; Pagefind only sees the hidden native trigger.
  expect(siteUi).toContain("lazy.setAttribute('aria-expanded', String(open))");
  expect(siteUi).toContain("lazy.setAttribute('aria-controls', dialog.id)");
  expect(siteUi).toContain('focusInvoker');
  expect(siteUi).toContain("modal.addEventListener('close', onDialogClose, true)");
  expect(siteUi).toContain('event.stopImmediatePropagation()');
  expect(siteUi).toContain("import('/pagefind/pagefind-component-ui.js')");
});

test('Oros theme keeps the Pagefind modal close button visible at every viewport', async () => {
  const shell = await readFile(join(orosRoot, 'src/theme/shell.css'), 'utf8');
  expect(shell).toContain('pagefind-modal dialog.pf-modal .pf-modal-header .pf-modal-close');
  expect(shell).toContain('display: flex !important;');
});
