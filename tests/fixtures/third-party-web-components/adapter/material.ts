import '@lit-labs/ssr-client/lit-element-hydrate-support.js';
import { MdFilledButton } from '@material/web/button/filled-button.js';

const host = document.querySelector('md-filled-button');
if (!(host instanceof MdFilledButton) || host.renderRoot || !host.hasAttribute('defer-hydration')) {
  throw Error('Expected the registered Material button to wait for hydration');
}
host.addEventListener('click', () => {
  if (!host.isConnected) return;
  host.dataset.clicks = String(Number(host.dataset.clicks ?? 0) + 1);
});
host.removeAttribute('defer-hydration');

const form = host.closest('form');
if (form) {
  await host.updateComplete;
  const native = form.querySelector('button');
  if (native && native !== document.activeElement && host.form === form) {
    native.hidden = true;
    host.parentElement!.hidden = false;
  }
}
