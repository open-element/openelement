/** @jsxImportSource @openelement/element */

/** The authored hit counter the browser probe reads after clicking the host control. */
interface InteropGeneratedHostState {
  generatedHostHits?: number;
}

/**
 * interop-generated-host — the real generated Native Custom Element host.
 *
 * Authored as a plain Beta 4 function component: the compiler infers liveness
 * from the `onClick` handler and Shadow DOM from the `<template shadowrootmode>`
 * root, then emits a live island (`defineIsland`) with the authored slots, the
 * static `part` attribute and the lowered event listener. The module executes
 * no registration.
 *
 * The fixture page places the four foreign probe tags as this host's light
 * children; the native slots below project them (named caption first, then the
 * default slot), which is what makes the generated host a real composition
 * boundary for the canonical corpus.
 */
export default function InteropGeneratedHost(_props: { id?: string }) {
  const noteAuthoredHit = () => {
    const state = (
      globalThis as typeof globalThis & {
        __interopState?: InteropGeneratedHostState;
      }
    ).__interopState;
    if (state) state.generatedHostHits = (state.generatedHostHits ?? 0) + 1;
  };

  return (
    <template shadowrootmode='open'>
      <section id='generated-panel'>
        <slot name='caption'></slot>
        <button
          id='generated-control'
          part='control'
          type='button'
          onClick={noteAuthoredHit}
        >
          generated host
        </button>
        <slot></slot>
      </section>
    </template>
  );
}
