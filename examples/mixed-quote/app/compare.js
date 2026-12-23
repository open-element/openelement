import { createRouter } from '@openelement/router/router/client';

export function compareQuotes(setQuantity) {
  const router = createRouter({
    mode: 'history',
    routes: [{ path: '/:quantity(2|4)', pattern: { search: 'live' }, tagName: 'order-editor' }],
    onChange() {
      setQuantity(Number(router.params.quantity));
      for (const link of document.querySelectorAll('nav a[data-prefix]')) {
        link.href = link.dataset.prefix + router.params.quantity;
      }
      showCurrent();
    },
  });
  const showCurrent = () => {
    for (const link of document.querySelectorAll('#compare a')) {
      if (link.getAttribute('href') === router.currentPath)
        link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
  };
  showCurrent();
  window.addEventListener('pagehide', (event) => {
    if (!event.persisted) router.dispose();
  });
}
