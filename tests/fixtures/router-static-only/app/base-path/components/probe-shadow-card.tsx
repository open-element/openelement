import { ref } from '@openelement/element';
import './probe-shadow-card.css';

/**
 * Shadow-root half of the CSS delivery probe.
 *
 * The component returns a native `<template shadowrootmode="open">` root, so
 * the build emits a Declarative Shadow DOM template and copies the authored
 * stylesheet verbatim to `client/assets/oe-probe-shadow-card.css`, declaring
 * it as a marked `<link data-oe-static-styles>` INSIDE the template. The sheet
 * is self-contained (its token custom property is declared in the same file)
 * because clean-slate shadow CSS is copied without an `@import` bundling pass.
 * Its background image names a base-prefixed public asset.
 *
 * The nested `<light-probe-card>` is a raw custom-element tag inside a live
 * island (component call sites are not allowed in live client code); the
 * sibling island upgrades the element inside this shadow tree, where the
 * document-head light sheet does not reach it.
 */
export default function ProbeShadowCard() {
  const root = ref<HTMLElement>();
  return (
    <template shadowrootmode="open">
      <article ref={root} class="shadow-card">
        <span class="probe-shadow-imported">shadow</span>
        <light-probe-card class="nested-light-card" count="3"></light-probe-card>
      </article>
    </template>
  );
}
