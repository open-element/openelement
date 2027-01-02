import { signal } from '@openelement/element';

/**
 * Nested shadow island toggled by `subpage-card`; it mounts into the shadow
 * tree once its custom element is defined and increments its own signal.
 */
export default function SubpageLate() {
  const count = signal(0);
  return (
    <template shadowrootmode="open">
      <button type="button" onClick={() => count.value++}>Nested {count.value}</button>
    </template>
  );
}
