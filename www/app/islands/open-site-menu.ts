/**
 * open-site-menu — Lit T0 progressive-enhancement carrier for the server-rendered
 * mobile navigation disclosure and theme appearance controls in app/layout.tsx.
 */
import { LitElement } from 'lit';
import { defineIslandConfig } from '@openelement/router';
import { installSiteMenu, uninstallSiteMenu } from '../site-ui/open-site-menu-controller.ts';

export const openElement = defineIslandConfig({
  tag: 'open-site-menu',
  root: 'light',
  hydrate: 'load',
  ssr: false,
});

export default class OpenSiteMenu extends LitElement {
  protected override createRenderRoot(): HTMLElement {
    return this;
  }

  protected override shouldUpdate(): boolean {
    return false;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    installSiteMenu(this, {
      openLabel: this.getAttribute('open-label') || 'Open navigation',
      closeLabel: this.getAttribute('close-label') || 'Close navigation',
    });
  }

  override disconnectedCallback(): void {
    uninstallSiteMenu(this);
    super.disconnectedCallback();
  }
}
