import ts from 'typescript';
import type { ErrorPayload } from 'vite';
import type { RouteEntry } from './framework.ts';

// Keep the working document during incomplete saves. Vite displays the
// parser error directly instead of requesting a page known to fail SSR.
export function pageSyntaxError(file: ts.SourceFile): ErrorPayload['err'] | undefined {
  const { parseDiagnostics } = file as ts.SourceFile & {
    readonly parseDiagnostics?: readonly ts.Diagnostic[];
  };
  const error = parseDiagnostics?.[0];
  if (!error) return;
  const { line, character } = file.getLineAndCharacterOfPosition(error.start ?? 0);
  return {
    message: ts.flattenDiagnosticMessageText(error.messageText, '\n'),
    stack: '',
    id: file.fileName,
    loc: { file: file.fileName, line: line + 1, column: character },
  };
}

// Only patch one literal leaf of an unconditional page return. The rest of
// the module must match byte-for-byte, including metadata and imports.
// No document fetch: re-running loaders or middleware can have side effects.
interface PageEdit {
  path: string;
  tags: string[];
  from: string;
  to: string;
}
export function pageTextEdit(
  before: RouteEntry,
  after: RouteEntry,
  file: ts.SourceFile,
): PageEdit | undefined {
  const old = before.source;
  const next = after.source;
  if (
    !old ||
    !next ||
    old === next ||
    !before.functionPage ||
    before.functionPage !== after.functionPage ||
    before.path !== after.path ||
    before.path === '/404' ||
    before.params?.length ||
    before.type !== 'page' ||
    after.type !== 'page'
  )
    return;

  const fn = file.statements.find(
    (s): s is ts.FunctionDeclaration =>
      ts.isFunctionDeclaration(s) && s.name?.text === before.functionPage,
  );
  const statements = fn?.body?.statements;
  const statement = statements?.at(-1);
  if (!statements || !statement || !ts.isReturnStatement(statement)) return;
  for (const s of statements) {
    if (s === statement) break;
    if (!ts.isVariableStatement(s) || !(s.declarationList.flags & ts.NodeFlags.Const)) return;
  }
  let root = statement.expression;
  while (root && ts.isParenthesizedExpression(root)) root = root.expression;
  let start = 0;
  while (start < old.length && old[start] === next[start]) start++;
  const tags: string[] = [];
  function visitChild(node: ts.JsxElement | ts.JsxFragment): PageEdit | undefined {
    const child = node.children.find((c) => c.pos <= start && c.end > start);
    return child && visit(child);
  }
  const visit = (node: ts.Node): PageEdit | undefined => {
    if (ts.isJsxFragment(node)) {
      return visitChild(node);
    }
    if (!ts.isJsxElement(node) || node.pos > start || node.end <= start) return;
    const tag = node.openingElement.tagName.getText(file);
    if (!/^[a-z][a-z0-9]*$/.test(tag)) return;
    tags.push(tag);
    const text = node.children[0];
    if (node.children.length !== 1 || !text || !ts.isJsxText(text)) {
      return visitChild(node);
    }
    if (!/^(h[1-6]|p|span|strong|em|li|a|small|label|button|div)$/.test(tag)) return;
    const end = text.end + old.length - next.length;
    if (start < text.pos || end <= text.pos || old.slice(end) !== next.slice(text.end)) return;
    // One line of text, optionally surrounded by indentation on separate lines.
    const literal = /^(?:[ \t]*\r?\n[ \t]*)?([^<>{}&\r\n]+?)(?:[ \t]*\r?\n[ \t]*)?$/;
    const from = literal.exec(old.slice(text.pos, end))?.[1];
    const to = literal.exec(next.slice(text.pos, text.end))?.[1];
    if (!from || !to || from.trim() !== from || to.trim() !== to) return;
    return { path: before.path, tags: tags.reverse(), from, to };
  };
  return root && visit(root);
}

export const DEV_PAGE_CLIENT = 'client/open-page-hmr.js';
export const pageClientCode = `
if (import.meta.hot) {
  import.meta.hot.on('open:page-text', ({path, tags, from, to, layout}) => {
    const base = import.meta.env.BASE_URL;
    const raw = location.pathname;
    // Encoded separators cannot safely identify a route segment.
    if (/%2f/i.test(raw + base)) return location.reload();
    try {
      const route = decodeURIComponent(base) + path.slice(1);
      const current = decodeURIComponent(raw);
      if (current !== route && current !== route + '/') return;
    } catch {
      return location.reload();
    }
    const matches = [...document.getElementsByTagName(tags[0])].filter(el =>
      el.childNodes.length === 1 && el.firstChild.nodeType === 3 && el.textContent === from);
    const el = matches[0];
    if (matches.length !== 1 || el.isContentEditable) return location.reload();
    let ancestor = el;
    let root;
    for (const tag of tags) {
      if (ancestor?.localName !== tag) return location.reload();
      root = ancestor;
      ancestor = ancestor.parentElement;
    }
    for (let p = ancestor; p; p = p.parentElement) {
      if (!p.localName.includes('-')) continue;
      // Only the declared layout's default slot may contain the page.
      const slot = p === ancestor ? root.assignedSlot : ancestor;
      if (p.localName !== layout || !(slot instanceof HTMLSlotElement) || slot.name) return location.reload();
      layout = undefined;
    }
    el.firstChild.data = to;
  });
}
`;
