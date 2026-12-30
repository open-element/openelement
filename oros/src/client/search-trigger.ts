/**
 * Keep the Pagefind trigger's accessible name aligned with its visible label.
 *
 * Pagefind renders the shortcut keys as visible text with `aria-hidden="true"`
 * while its button `aria-label` contains only the placeholder. Axe's
 * `label-content-name-mismatch` (WCAG 2.5.3) flags that on desktop, where the
 * keys are visible. Include the rendered keys in the accessible name so the
 * browser's speech input can match what the user sees.
 */
export function searchTriggerLabel(placeholder: string, shortcut: string): string {
  const label = placeholder.trim();
  const keys = shortcut.replace(/\s+/g, ' ').trim();
  return keys ? `${label} ${keys}` : label;
}

export function syncSearchTriggerLabels(root: ParentNode): void {
  for (const trigger of root.querySelectorAll<Element>('pagefind-modal-trigger')) {
    const button = trigger.querySelector<HTMLButtonElement>('.pf-trigger-btn');
    if (!button) continue;
    const placeholder = trigger.getAttribute('placeholder')?.trim() ?? '';
    const current = button.getAttribute('aria-label')?.trim() ?? '';
    const base = placeholder || current;
    if (!base) continue;
    const keys = Array.from(
      trigger.querySelectorAll<Element>('.pf-trigger-shortcut .pf-trigger-key'),
    )
      .map((key) => key.textContent?.trim() ?? '')
      .filter(Boolean);
    const shortcut = keys.length
      ? keys.join(' ')
      : (trigger.querySelector('.pf-trigger-shortcut')?.textContent ?? '')
          .replace(/\s+/g, ' ')
          .trim();
    const label = searchTriggerLabel(base, shortcut);
    if (button.getAttribute('aria-label') !== label) button.setAttribute('aria-label', label);
  }
}
