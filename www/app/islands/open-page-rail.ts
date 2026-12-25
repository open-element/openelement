/**
 * open-page-rail — Lit T0 scrollspy enhancer for server-rendered page outlines.
 *
 * The outline markup (<nav> + mobile <details>) is rendered statically on the
 * server by PageRailOutline so it works without JavaScript and carries zero
 * JSON prop payload in HTML. This Lit element upgrades in place on idle and
 * keeps `aria-current="location"` synchronized with scroll position.
 */
import { LitElement } from 'lit';
import { defineIslandConfig } from '@openelement/router';
import {
  installRailScrollspy,
  uninstallRailScrollspy,
} from '../site-ui/open-page-rail-controller.ts';

export const openElement = defineIslandConfig({
  tag: 'open-page-rail',
  root: 'light',
  hydrate: 'idle',
  ssr: false,
});

export default class OpenPageRail extends LitElement {
  protected override createRenderRoot(): HTMLElement {
    return this;
  }

  protected override shouldUpdate(): boolean {
    return false;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    installRailScrollspy(this);
  }

  override disconnectedCallback(): void {
    uninstallRailScrollspy(this);
    super.disconnectedCallback();
  }
}
