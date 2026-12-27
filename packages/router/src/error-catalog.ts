import * as tables from './internal/error-codes.ts';

/** Stable diagnostic identifiers exposed by Router. */
export const errorCodes: readonly string[] = Object.freeze(
  [
    ...new Set(
      Object.values(tables).flatMap((table) =>
        table && typeof table === 'object'
          ? (Object.values(table) as unknown[]).filter(
              (value): value is string => typeof value === 'string' && /^OE[_-]/.test(value),
            )
          : [],
      ),
    ),
  ].sort(),
);
