/**
 * Strict bare-origin parsing shared by the Node HTTP boundary and the
 * deployment environment parser.
 *
 * A bare origin is exactly `${scheme}://${authority}` with an http(s) scheme,
 * a non-empty host, and no credentials, path, query or fragment. `new URL`
 * accepts many spellings that are not bare origins (`https://example.test/a`,
 * `https://user@example.test`, `https://example.test?q=1`), so callers that
 * turn an untrusted authority into an origin must use this predicate instead
 * of trimming a trailing slash.
 */
export function parseBareOrigin(candidate: string): string {
  if (typeof candidate !== 'string' || candidate.length === 0) {
    throw new Error('Invalid bare origin');
  }
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    throw new Error('Invalid bare origin');
  }
  if (
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    url.origin === 'null' ||
    url.username !== '' ||
    url.password !== '' ||
    url.hostname === '' ||
    url.pathname !== '/' ||
    url.search !== '' ||
    url.hash !== ''
  ) {
    throw new Error('Invalid bare origin');
  }
  return url.origin;
}
