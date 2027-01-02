/** @jsxImportSource @openelement/element */
import { onConnect } from '@openelement/element';

/**
 * interop-fixture — canonical Web Components contract corpus island.
 *
 * A live Beta 4 function component whose root is a native DSD
 * `<template shadowrootmode="open">`: the compiler emits the island with a
 * shadow root, so the probes live in this island's OWN shadow root as the
 * browser qualification expects. The probe definitions live in
 * ../client/interop-client.ts and register when the island activates; the
 * browser qualification asserts the native Custom Element contract against
 * the upgraded DOM.
 *
 * The import inside `onConnect` is the registration: the module defines the
 * probes on evaluation and ESM's module cache makes a second connection a
 * no-op, so no guard is needed.
 */
export default function InteropFixture() {
  onConnect(() => {
    void import('../client/interop-client.ts');
  });

  return (
    <template shadowrootmode='open'>
      <main id='interop-main'>
        <h1>OpenElement Web Components interoperability corpus</h1>
        <interop-child-host id='children'>
          <interop-native-probe id='native-child' value='native-child'>
            Native child
          </interop-native-probe>
          <interop-lit-probe id='lit-child' value='lit-child'>
            Lit child
          </interop-lit-probe>
          <interop-fast-probe id='fast-child' value='fast-child'>
            FAST child
          </interop-fast-probe>
          <interop-stencil-probe id='stencil-child' disabled='true'>
            Stencil child
          </interop-stencil-probe>
        </interop-child-host>
        <section id='application-dependencies'>
          <h2>Application dependencies</h2>
          <interop-native-probe
            id='native-dependency'
            value='native-dependency'
          >
            Native dependency
          </interop-native-probe>
          <interop-lit-probe id='lit-dependency' value='lit-dependency'>
            Lit dependency
          </interop-lit-probe>
          <interop-fast-probe id='fast-dependency' value='fast-dependency'>
            FAST dependency
          </interop-fast-probe>
          <interop-stencil-probe id='stencil-dependency' disabled='true'>
            Stencil dependency
          </interop-stencil-probe>
        </section>
        <section id='fresh-probes' aria-hidden='true'></section>
      </main>
    </template>
  );
}
