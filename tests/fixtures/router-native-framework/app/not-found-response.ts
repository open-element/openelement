import { escapeHtml } from '@openelement/element/html';

/** 404 response returned by a loader/action when a requested note does not exist. */
export function missingNoteResponse(message: string): Response {
  const html = [
    '<!doctype html><html lang="en"><head>',
    '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>app-flow-native fixture — not found</title>',
    '</head><body><main>',
    '<h1 id="styled-404">app-flow-native styled not found</h1>',
    `<p>${escapeHtml(message)}</p>`,
    '<a id="back-home" href="/">Home</a>',
    '</main></body></html>',
  ].join('');
  return new Response(html, {
    status: 404,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}
