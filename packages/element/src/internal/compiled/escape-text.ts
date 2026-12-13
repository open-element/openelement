const TEXT_ESCAPE_PATTERN = /[&<>]/;

/**
 * Compiled text nodes escape only &, < and >. Preserve quotes for byte parity
 * during SSR adoption. Attributes use escapeAttr or escapeHtml to escape quotes too.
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
