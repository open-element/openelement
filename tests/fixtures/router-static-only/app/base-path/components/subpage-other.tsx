import { signal } from '@openelement/element';

/**
 * Island appended by trusted author markup / other base-path routes. Its
 * host is upgraded once the island chunk (loaded through the page's island
 * catalogue) defines the custom element.
 */
export default function SubpageOther() {
  const count = signal(0);
  return (
    <template shadowrootmode="open">
      <button type="button" onClick={() => count.value++}>Other {count.value}</button>
    </template>
  );
}
