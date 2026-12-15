import type { ShikiTransformer } from 'shiki';
export const highlightClasses: ShikiTransformer;
export function createCodeHighlighter(
  langs: string[],
  tokenizeTimeLimit?: number,
): Promise<{ dispose(): void; render(code: string, lang: string): string }>;
