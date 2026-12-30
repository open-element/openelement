import {
  AuthoringErrorCode,
  ClaimErrorCode,
  CompilerErrorCode,
  ContextErrorCode,
  EachKeyErrorCode,
  ErrorCode,
  FacadeErrorCode,
  KernelErrorCode,
  ProgramErrorCode,
  RuntimeErrorCode,
  ServerErrorCode,
  StyleErrorCode,
} from '@openelement/protocol/errors';

const codeTables: readonly Record<string, string>[] = [
  ProgramErrorCode,
  EachKeyErrorCode,
  RuntimeErrorCode,
  KernelErrorCode,
  ContextErrorCode,
  StyleErrorCode,
  ClaimErrorCode,
  ServerErrorCode,
  CompilerErrorCode,
  AuthoringErrorCode,
  FacadeErrorCode,
  ErrorCode,
];

const legacyCodes = new Set([
  'SSR_DOM_ACCESS_UNSUPPORTED',
  'RENDER_ERROR',
  'SSR_RENDER_ERROR',
  'UNKNOWN',
  'BOUNDARY_CAUGHT',
]);

function isCatalogueCode(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    (value.startsWith('OE_') || value.startsWith('OPEN_ELEMENT_') || legacyCodes.has(value))
  );
}

/** Stable diagnostic identifiers exposed by Element. */
export const errorCodes: readonly string[] = Object.freeze(
  [...new Set(codeTables.flatMap((table) => Object.values(table)).filter(isCatalogueCode))].sort(),
);
