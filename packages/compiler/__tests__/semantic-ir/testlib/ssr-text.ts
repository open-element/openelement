import {
  parseHtml,
  TestDocument,
  type TestNode,
} from '../../../../element/__tests__/compiled-runtime/test-dom.ts';

function textContent(node: TestNode): string {
  if (node.nodeType === 8) return '';
  if (node.nodeType === 3) return node.data;
  return node.childNodes.map(textContent).join('');
}

/** Read the text nodes of serialized SSR fixtures, including shadow template contents. */
export function visibleText(html: string): string {
  return textContent(parseHtml(new TestDocument(), html));
}

export function trimmedText(html: string): string {
  return visibleText(html).trim();
}
