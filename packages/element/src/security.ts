const TRUSTED_HTML: unique symbol = Symbol('openElement.trustedHtml');

/** Opaque capability marking caller-vetted HTML. */
export interface TrustedHtml {
  readonly html: string;
  readonly [TRUSTED_HTML]: true;
}

/** Mark an HTML string as explicitly trusted. */
export function trustedHtml(html: string): TrustedHtml {
  return Object.freeze({ html, [TRUSTED_HTML]: true as const });
}

/** Runtime brand check for {@link TrustedHtml}. */
export function isTrustedHtml(value: unknown): value is TrustedHtml {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Partial<TrustedHtml>)[TRUSTED_HTML] === true &&
    typeof (value as TrustedHtml).html === 'string'
  );
}

/** Extract the raw markup from a branded {@link TrustedHtml} value. */
export function unwrapTrustedHtml(value: TrustedHtml): string {
  return value.html;
}
