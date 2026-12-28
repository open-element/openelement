import { fromHtml } from 'hast-util-from-html';

interface HtmlNode {
  readonly type: string;
  readonly tagName?: string;
  readonly properties?: Readonly<Record<string, unknown>>;
  readonly value?: string;
  readonly children?: readonly HtmlNode[];
}

export interface InlineScript {
  readonly src: string | undefined;
  readonly text: string;
}

/**
 * Return every inline or inline-bodied script in a rendered document. Uses a
 * real HTML parser rather than a tag regex so casing, whitespace-bearing end
 * tags and raw-text content follow the browser's parsing rules.
 */
export function inlineScriptTags(html: string): InlineScript[] {
  const scripts: InlineScript[] = [];
  const visit = (node: HtmlNode): void => {
    if (node.type === 'element' && node.tagName === 'script') {
      const src = node.properties?.src;
      const text = (node.children ?? [])
        .filter((child) => child.type === 'text')
        .map((child) => child.value ?? '')
        .join('');
      scripts.push({ src: typeof src === 'string' ? src : undefined, text });
    }
    for (const child of node.children ?? []) visit(child);
  };
  visit(fromHtml(html) as unknown as HtmlNode);
  return scripts.filter((script) => script.src === undefined || script.text.trim().length > 0);
}
