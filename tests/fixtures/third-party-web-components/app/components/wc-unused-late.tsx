/**
 * wc-unused-late — a live island this page never hosts (negative control).
 *
 * The build emits an island chunk for every live component under
 * `app/components`, but the page's island registry only names hosts that were
 * rendered. This tag therefore stays unregistered and its chunk is never
 * requested.
 */
import { onConnect } from '@openelement/element';

export default function WcUnusedLate() {
  onConnect(() => {});
  return (
    <template shadowrootmode="open">
      <span id="unused-late-ready">never hosted on this page</span>
    </template>
  );
}
