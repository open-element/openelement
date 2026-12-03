/**
 * Compiler modules that declare diagnostic codes as a constant vocabulary map
 * (`const CODES = { shape: 'OEC9040', ... }`) rather than as throwing literals.
 * The authoring grammar keeps one such map so the frontend and the grammar
 * speak the same vocabulary; the codes are real and must be documented, so the
 * map is read here and each entry's own JSDoc becomes its catalog message.
 */
export const COMPILER_CODE_MAP_SOURCES = [
  'packages/compiler/src/internal/compiler/semantic-core/component-body-grammar.ts',
];

/** Parse `name: 'OECxxxx'` entries with their leading JSDoc from a code map. */
export function extractCodeMapCodes(
  text: string,
): Array<{ code: string; message: string; line: number }> {
  const entries: Array<{ code: string; message: string; line: number }> = [];
  const lines = text.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const match = lines[index]?.match(/^\s*(\w+):\s*'(OEC\d{4})',/);
    if (!match) continue;
    let message = '';
    let cursor = index - 1;
    while (cursor >= 0 && lines[cursor]?.trim() === '') cursor -= 1;
    if (cursor >= 0 && lines[cursor]?.trim().endsWith('*/')) {
      const block: string[] = [];
      let scan = cursor;
      while (scan >= 0) {
        block.unshift(lines[scan]!.trim());
        if (lines[scan]!.trim().startsWith('/**')) break;
        scan -= 1;
      }
      message = block
        .join(' ')
        .replace(/^\/\*\*/, '')
        .replace(/\*\/$/, '')
        .replace(/\s+/g, ' ')
        .trim();
    }
    entries.push({ code: match[2]!, message, line: index + 1 });
  }
  return entries;
}
