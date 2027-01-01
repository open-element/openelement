/** Serialize a value as pretty-printed JSON with a trailing newline. */
export function formatJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/** Insert markup before a tolerant HTML body close tag. */
export function insertBeforeBodyClose(html: string, content: string): string {
  const lower = html.toLowerCase();
  let index = -1;
  let from = 0;
  while (from < lower.length) {
    const found = lower.indexOf('</body', from);
    if (found === -1) break;
    let cursor = found + 6;
    while (
      cursor < html.length &&
      (html[cursor] === ' ' ||
        html[cursor] === '\t' ||
        html[cursor] === '\n' ||
        html[cursor] === '\r' ||
        html[cursor] === '\f')
    ) {
      cursor++;
    }
    if (html[cursor] === '>') {
      index = found;
      break;
    }
    from = found + 1;
  }
  if (index === -1) return `${html}\n${content}\n`;
  return `${html.slice(0, index)}${content}\n${html.slice(index)}`;
}
