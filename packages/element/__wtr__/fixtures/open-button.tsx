/**
 * Local production-style button fixture for the element browser conformance
 * suite: a shadow-root generated element with a declared stylesheet and a
 * composed `open-click` event. It replaces the removed @openelement/ui sample
 * while preserving the suite's assertions.
 */
export const openElement: {
  root: 'shadow';
  delegatesFocus: true;
  formAssociated: true;
  styles: string[];
  properties: { disabled: { default: false; reflect: true } };
} = {
  root: 'shadow',
  delegatesFocus: true,
  formAssociated: true,
  styles: ['./open-button.css'],
  properties: { disabled: { default: false, reflect: true } },
};

function OpenButton(props: { disabled: boolean }) {
  return (
    <span
      class="button-wrapper"
      onClick={(event: Event) => {
        if (props.disabled) return;
        const host = (event.currentTarget as HTMLElement).getRootNode() as ShadowRoot;
        host.host.dispatchEvent(
          new CustomEvent('open-click', { bubbles: true, composed: true }),
        );
      }}
    >
      <button type="button" part="control" disabled={props.disabled}>
        <slot></slot>
      </button>
    </span>
  );
}

export default OpenButton;
