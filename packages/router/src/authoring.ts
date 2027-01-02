import { OpenElementError } from '@openelement/protocol/errors';
import { isUnsafeUrlValue } from '@openelement/protocol/security';

/** Request-scoped context handed to page loaders. */
export interface LoaderContext {
  readonly request: Request;
  readonly url: URL;
  readonly params: Readonly<Record<string, string>>;
  readonly searchParams: URLSearchParams;
}

/** Request-scoped context handed to page actions. */
export interface ActionContext extends LoaderContext {
  formData(): Promise<FormData>;
}

/** Props received by a page default export. */
export interface PageProps<TData = unknown, TActionData = unknown> {
  readonly data?: TData;
  readonly actionData?: TActionData;
  readonly actionFailure?: ActionFailure<unknown>;
  readonly params: Readonly<Record<string, string>>;
  readonly url: URL;
  readonly request?: Request;
}

/** Props handed to an error boundary component. */
export interface ErrorBoundaryProps {
  readonly error: unknown;
  readonly status: number;
}

/** Continuation passed to a global middleware. */
export type MiddlewareNext = () => Promise<Response>;

/** WinterCG request middleware. */
export type Middleware = (request: Request, next: MiddlewareNext) => Response | Promise<Response>;

const ACTION_FAILURE_BRAND = 'openElement.actionFailure';
const REDIRECT_BRAND = 'openElement.redirect';
const ACTION_FAILURE_SYMBOL: symbol = Symbol.for('oe.router.fail');
const REDIRECT_SYMBOL: symbol = Symbol.for('oe.router.redirect');

/** Structured action validation failure carrying an HTTP status and payload. */
export class ActionFailure<T = unknown> {
  readonly status: number;
  readonly data: T;
  readonly __oeActionFailure: true = true;
  readonly __oeBrand: string = ACTION_FAILURE_BRAND;

  constructor(status: number, data: T) {
    if (!Number.isInteger(status) || status < 400 || status > 599) {
      throw new RangeError(`ActionFailure status must be an integer 400-599, got ${status}`);
    }
    this.status = status;
    this.data = data;
    Object.defineProperty(this, ACTION_FAILURE_SYMBOL, { value: true, enumerable: false });
  }
}

/** Create an action validation failure rendered back into the page with `status`. */
export function fail<T>(status: number, data: T): ActionFailure<T> {
  return new ActionFailure(status, data);
}

/** Structural guard for {@link ActionFailure}. */
export function isActionFailure(value: unknown): value is ActionFailure<unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<PropertyKey, unknown>;
  if (
    typeof record.status !== 'number' ||
    !Number.isInteger(record.status) ||
    record.status < 400 ||
    record.status > 599
  ) {
    return false;
  }
  return record[ACTION_FAILURE_SYMBOL] === true;
}

const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/** Declarative redirect outcome returned by loaders and actions. */
export class RedirectResponse {
  readonly location: string;
  readonly status: number;
  readonly __oeRedirect: true = true;
  readonly __oeBrand: string = REDIRECT_BRAND;

  constructor(location: string, status: number = 303) {
    if (typeof location !== 'string' || location.length === 0 || hasControlChar(location)) {
      throw new OpenElementError(
        'OE_ROUTER_UNSAFE_REDIRECT',
        'Redirect location must be a non-empty URL without control characters.',
        { reason: 'Header injection and empty redirects are refused.' },
      );
    }
    const normalized = location.trimStart();
    if (
      normalized.startsWith('//') ||
      normalized.startsWith('/\\') ||
      normalized.startsWith('\\\\')
    ) {
      throw new OpenElementError(
        'OE_ROUTER_UNSAFE_REDIRECT',
        `Refusing protocol-relative redirect ${JSON.stringify(location)}.`,
        { reason: 'Protocol-relative redirect targets are refused.' },
      );
    }
    const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(normalized);
    if (scheme) {
      const protocol = scheme[1]!.toLowerCase();
      if (protocol !== 'http' && protocol !== 'https') {
        throw new OpenElementError(
          'OE_ROUTER_UNSAFE_REDIRECT',
          `Refusing unsafe redirect protocol in ${JSON.stringify(location)}.`,
          { reason: 'Only http(s), relative, or same-scheme URLs may be redirect targets.' },
        );
      }
    }
    if (isUnsafeUrlValue(location)) {
      throw new OpenElementError(
        'OE_ROUTER_UNSAFE_REDIRECT',
        `Refusing unsafe redirect protocol in ${JSON.stringify(location)}.`,
        { reason: 'Only http(s), relative, or same-scheme URLs may be redirect targets.' },
      );
    }
    if (!Number.isInteger(status) || !REDIRECT_STATUSES.has(status)) {
      throw new OpenElementError(
        'OE_ROUTER_UNSAFE_REDIRECT',
        `Unsupported redirect status: ${String(status)}.`,
        { reason: 'Use 301, 302, 303, 307, or 308.' },
      );
    }
    this.location = location;
    this.status = status;
    Object.defineProperty(this, REDIRECT_SYMBOL, { value: true, enumerable: false });
  }
}

/** Create a redirect outcome; defaults to POST-Redirect-GET 303. */
export function redirect(location: string, status: number = 303): RedirectResponse {
  return new RedirectResponse(location, status);
}

/** Guard for {@link RedirectResponse}. */
export function isRedirectResponse(value: unknown): value is RedirectResponse {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<PropertyKey, unknown>;
  return (
    record[REDIRECT_SYMBOL] === true &&
    typeof record.location === 'string' &&
    record.location.length > 0 &&
    typeof record.status === 'number' &&
    Number.isInteger(record.status) &&
    record.status >= 300 &&
    record.status <= 399
  );
}
