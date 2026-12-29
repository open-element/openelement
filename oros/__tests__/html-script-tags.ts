import { fromHtml } from 'hast-util-from-html';

interface HtmlNode {
  readonly type: string;
  readonly tagName?: string;
  readonly properties?: Readonly<Record<string, unknown>>;
  readonly value?: string;
  readonly children?: readonly HtmlNode[];
  readonly content?: HtmlNode;
}

export interface ScriptTag {
  readonly src: string | undefined;
  readonly text: string;
}

/**
 * Return every script element in a rendered document, including scripts inside
 * inert `<template>` content. Uses a real HTML parser rather than a tag regex so
 * casing, spacing-bearing attributes/end tags and raw-text content follow the
 * browser's parsing rules.
 */
export function scriptTags(html: string): ScriptTag[] {
  const scripts: ScriptTag[] = [];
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
    if (node.content) visit(node.content);
  };
  visit(fromHtml(html) as unknown as HtmlNode);
  return scripts;
}

/**
 * Return every inline or inline-bodied script in a rendered document: a script
 * without `src` or a script with an external `src` that also carries body text.
 */
export function inlineScriptTags(html: string): ScriptTag[] {
  const scripts = scriptTags(html);
  return scripts.filter((script) => script.src === undefined || script.text.trim().length > 0);
}
