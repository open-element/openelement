export function staleDocument(key) {
  const rendered = document.querySelector('[data-quote-template]')?.dataset.quoteTemplate;
  const navigation = performance.getEntriesByType('navigation')[0]?.type;
  const expected = history.state?.quoteRetry;
  if (expected) history.replaceState(null, '');
  if (rendered === key) return false;

  // Retry a direct visit. A second save can beat Vite's websocket on reload.
  // Allow one more reload only if SSR caught up to the first module.
  if (navigation === 'navigate') {
    if (history.state === null) history.replaceState({ quoteRetry: key }, '');
    location.reload();
  } else if (navigation === 'reload' && expected && rendered === expected) {
    location.reload();
  }
  return true;
}
