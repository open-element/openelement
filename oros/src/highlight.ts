import type { ShikiTransformer } from 'shiki';

// Repeated token spans use short selectors scoped under .shiki. Keep the
// semantic palette variables shared by highlighted code and site themes.
const TOKEN_COLOR_CLASSES = new Map([
  ['shiki-token-comment', 'hc-c'],
  ['shiki-token-punctuation', 'hc-p'],
  ['shiki-token-constant', 'hc-n'],
  ['shiki-token-string', 'hc-s'],
  ['shiki-token-string-expression', 'hc-x'],
  ['shiki-token-keyword', 'hc-k'],
  ['shiki-token-function', 'hc-f'],
  ['shiki-token-parameter', 'hc-a'],
  ['shiki-token-link', 'hc-l'],
  ['shiki-token-inserted', 'hc-i'],
  ['shiki-token-deleted', 'hc-d'],
  ['shiki-token-changed', 'hc-m'],
]);
const TOKEN_FONT_CLASSES = new Map([
  ['font-style:italic', 'shiki-italic'],
  ['font-weight:bold', 'shiki-bold'],
  ['text-decoration:underline', 'shiki-underline'],
  ['text-decoration:line-through', 'shiki-strike'],
  ['text-decoration:underline line-through', 'shiki-underline-strike'],
]);

export const highlightClasses: ShikiTransformer = {
  pre(node) {
    if (
      node.properties.style !==
      'background-color:var(--shiki-background);color:var(--shiki-foreground)'
    ) {
      throw new Error('[markdown] unexpected Shiki code-block style');
    }
    delete node.properties.style;
  },
  span(node) {
    const style = node.properties.style;
    if (typeof style !== 'string') return;
    for (const declaration of style.split(';')) {
      const color = /^color:var\(--(shiki-[a-z-]+)\)$/.exec(declaration)?.[1];
      if (color === 'shiki-foreground') continue;
      const name = color ? TOKEN_COLOR_CLASSES.get(color) : TOKEN_FONT_CLASSES.get(declaration);
      if (!name) throw new Error(`[markdown] unexpected Shiki token style '${declaration}'`);
      this.addClassToHast(node, name);
    }
    delete node.properties.style;
  },
  line(node) {
    // Unstyled tokens inherit the code block's foreground. Keep their actual
    // text and whitespace, without a span carrying the default color.
    node.children = node.children.flatMap((child) =>
      child.type === 'element' &&
      child.tagName === 'span' &&
      Object.keys(child.properties).length === 0
        ? child.children
        : [child],
    );
  },
};

// Use the same engine, theme and HTML policy for sites and embedded articles.
// Callers processing trusted repository snippets may opt out of Shiki's timeout.
export async function createCodeHighlighter(
  langs: string[],
  tokenizeTimeLimit?: number,
): Promise<{ dispose(): void; render(code: string, lang: string): string }> {
  const { createHighlighter, createCssVariablesTheme, createJavaScriptRegexEngine } =
    await import('shiki');
  const theme = createCssVariablesTheme({ variablePrefix: '--shiki-' });
  const engine = await createHighlighter({
    themes: [theme],
    langs,
    engine: createJavaScriptRegexEngine(),
  });
  return {
    dispose: () => engine.dispose(),
    render: (code, lang) =>
      engine.codeToHtml(code, { lang, theme, tokenizeTimeLimit, transformers: [highlightClasses] }),
  };
}
