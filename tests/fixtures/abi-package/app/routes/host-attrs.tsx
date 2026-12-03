import { definePage } from '@openelement/router';

/**
 * GH #1846 consumer page: a SERVER page hosting the light generated island with
 * the authored multi-word kebab-case boolean (`flag-on={true}`). The page lane
 * lowers the host to `__ssr('stock-flag', { 'flag-on': true })` — the raw-value
 * wire the fix seeds and the claim agrees with.
 */
export function HostAttrs() {
  return (
    <main class="host-home">
      {/* The authored RAW boolean, never the bare JSX shorthand: GH #1846 is
          about the raw `true`/`false`/number pairs the server page lane lowers
          into `__ssr(tag, props)`. The bare form authors `""` (the HTML
          presence encoding), a DIFFERENT wire that would not reproduce the
          defect this row pins. */}
      <stock-flag
        // oxlint-disable-next-line react/jsx-boolean-value
        flag-on={true}
      ></stock-flag>
    </main>
  );
}

export default definePage(HostAttrs, { head: { title: 'stock host attrs' } });
