import type { ServerResponse } from 'node:http';

type HeadersWithGetSetCookie = { getSetCookie?: () => string[] };

/** Copy Fetch Headers onto a Node ServerResponse, preserving multiple Set-Cookie values. */
export function copyResponseHeaders(headers: Headers, res: ServerResponse): void {
  const getSetCookie = (headers as unknown as HeadersWithGetSetCookie).getSetCookie;
  const setCookies = typeof getSetCookie === 'function' ? getSetCookie.call(headers) : null;
  headers.forEach((value, name) => {
    if (setCookies && name.toLowerCase() === 'set-cookie') return;
    res.setHeader(name, value);
  });
  if (setCookies && setCookies.length > 0) res.setHeader('Set-Cookie', setCookies);
}

/** Write a Fetch Response to a Node ServerResponse, preserving status and multi-cookie headers. */
export async function writeNodeResponse(response: Response, res: ServerResponse): Promise<void> {
  res.statusCode = response.status;
  res.statusMessage = response.statusText;
  copyResponseHeaders(response.headers, res);
  if (!response.body) {
    res.end();
    return;
  }
  for await (const chunk of response.body) res.write(Buffer.from(chunk));
  res.end();
}
