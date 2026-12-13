const TEXT_ESCAPE_PATTERN = /[&<>]/;

/**
 * escape-text.ts — the ONE text-node escape contract for the compiled
 * serializers (B1.1 audit remediation, #1272 / finding F3).
 *
 * The shared serialization kernel (`serializer/serialize-program.ts`, issue
 * #1469) emits every text-node byte of both serializer
 * entry points (the runtime seed serializer `runtime.ts` and the server
 * serializer `server/index.ts`) through this one helper; before the
 * convergence each carried a private byte-identical copy with no named owner
 * and no byte-level parity corpus (the parity guard
 * `compiled-escape-parity.test.ts` covered attributes only).
 *
 * The contract is deliberately reduced: `&`, `<`, `>` only. Quotes are NOT
 * escaped — they are inert in text content and the wire bytes must stay
 * stable for claim parity. Distinct contracts exist elsewhere and are NOT
 * this surface:
 * - `escapeAttr`/`escapeHtml` (`internal/core/html-escape.ts`) additionally
 *   escape quotes for the attribute context.
 */
export function escapeText(value: string): string {
  const first = value.search(TEXT_ESCAPE_PATTERN);
  if (first < 0) return value;
  const length = value.length;
  let last = 0;
  let out = '';
  for (let index = first; index < length; index += 1) {
    const code = value.charCodeAt(index);
    let replacement: string;
    if (code === 38) replacement = '&amp;';
    else if (code === 60) replacement = '&lt;';
    else if (code === 62) replacement = '&gt;';
    else continue;
    if (last < index) out += value.slice(last, index);
    out += replacement;
    last = index + 1;
  }
  return last < length ? out + value.slice(last) : out;
}
