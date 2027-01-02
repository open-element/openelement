import { ref } from '@openelement/element';
import './semantics-probe.css';

/**
 * CSS-semantics probe: a shadow-root island whose authored sheet carries
 * native CSS nesting, `@keyframes`, `@property`, `:host` and `::slotted()`.
 * The clean-slate build copies shadow sheets verbatim into the DSD template's
 * marked link, so the browser parses the authored constructs directly.
 * The route slots a light child (`.probe-slot`) into the component.
 */
export default function SemanticsProbe() {
  const shell = ref<HTMLElement>();
  return (
    <template shadowrootmode="open">
      <section ref={shell} class="semantics-shell">
        <slot name="label"></slot>
        <p class="nested-owner">
          <span class="nested-target">nested</span>
        </p>
        <span class="ratio-default">ratio default</span>
        <span class="ratio-invalid">ratio invalid</span>
      </section>
    </template>
  );
}
