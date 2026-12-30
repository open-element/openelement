import { expect, test } from 'vitest';
import { searchTriggerLabel, syncSearchTriggerLabels } from '../src/client/search-trigger.ts';

test('search trigger accessible name includes the visible shortcut keys', () => {
  const attributes = new Map([
    ['placeholder', 'Search docs'],
    ['aria-label', 'Search docs'],
  ]);
  const button = {
    getAttribute: (name: string) => attributes.get(name) ?? null,
    setAttribute: (name: string, value: string) => {
      attributes.set(name, value);
    },
  };
  const trigger = {
    getAttribute: (name: string) => attributes.get(name) ?? null,
    querySelector: (selector: string) => (selector === '.pf-trigger-btn' ? button : null),
    querySelectorAll: (selector: string) =>
      selector === '.pf-trigger-shortcut .pf-trigger-key'
        ? [{ textContent: '⌘' }, { textContent: 'K' }]
        : [],
  };
  const root = {
    querySelectorAll: (selector: string) =>
      selector === 'pagefind-modal-trigger' ? [trigger] : [],
  } as unknown as ParentNode;

  syncSearchTriggerLabels(root);
  expect(attributes.get('aria-label')).toBe('Search docs ⌘ K');
  expect(searchTriggerLabel('搜索文档', 'Ctrl K')).toBe('搜索文档 Ctrl K');
  expect(searchTriggerLabel('Search docs', '')).toBe('Search docs');
});
