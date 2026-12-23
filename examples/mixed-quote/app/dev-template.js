export function staleDocument(key) {
  const rendered = document.querySelector('[data-quote-template]')?.dataset.quoteTemplate;
  const expected = history.state?.quoteRetry;
  if (expected) {
    const { quoteRetry: _used, ...rest } = history.state;
    history.replaceState(Object.keys(rest).length ? rest : null, '');
  }
  if (rendered === key) return false;

  // Vite owns normal reloads. Only retry a stale first visit, or a second
  // save that reached SSR while the previous module was still in flight.
  const navigation = performance.getEntriesByType('navigation')[0]?.type;
  if (navigation === 'navigate' && history.state === null)
    history.replaceState({ quoteRetry: key }, '');
  if (navigation === 'navigate' || (navigation === 'reload' && expected && rendered === expected))
    location.reload();
  return true;
}
