/**
 * Lazy runtime adapter for the optional `typescript` peer (B4-12/ADR-0207).
 *
 * `@openelement/element` carries the compiler capability for build-time
 * entries (`./vite`, `./package`) while `typescript` is only an optional peer.
 * The packed compiler internals import this adapter instead of the bare
 * package, so importing a build-time entry never eagerly resolves an absent
 * peer; the first build operation fails closed with an actionable install
 * message. Pure runtime imports never reach this module.
 */
import { createRequire } from 'node:module';
import type ts from 'typescript';

type TypeScriptApi = typeof ts;

const requirePeer = createRequire(import.meta.url);
const PEER = 'typescript';
const INSTALL_COMMAND = 'npm install --save-dev typescript (or `pnpm add -D typescript`)';

/**
 * Module-scope constants in the compiler read these enum members while the
 * import graph is evaluated. Supplying the stable TypeScript numeric values
 * lets a build-time entry import cleanly without its optional peer; the first
 * actual compiler operation throws the actionable missing-peer error.
 */
const STATIC_ENUMS: Readonly<
  Record<
    'JsxEmit' | 'ModuleKind' | 'ModuleResolutionKind' | 'ScriptTarget' | 'SyntaxKind',
    Readonly<Record<string, number>>
  >
> = {
  JsxEmit: {
    None: 0,
    Preserve: 1,
    React: 2,
    ReactNative: 3,
    ReactJSX: 4,
    ReactJSXDev: 5,
  },
  ModuleKind: {
    None: 0,
    CommonJS: 1,
    AMD: 2,
    UMD: 3,
    System: 4,
    ES2015: 5,
    ES2020: 6,
    ES2022: 7,
    ESNext: 99,
    Node16: 100,
    Node18: 101,
    Node20: 102,
    NodeNext: 199,
    Preserve: 200,
  },
  ModuleResolutionKind: {
    Classic: 1,
    NodeJs: 2,
    Node10: 2,
    Node16: 3,
    NodeNext: 99,
    Bundler: 100,
  },
  ScriptTarget: {
    ES3: 0,
    ES5: 1,
    ES2015: 2,
    ES2016: 3,
    ES2017: 4,
    ES2018: 5,
    ES2019: 6,
    ES2020: 7,
    ES2021: 8,
    ES2022: 9,
    ES2023: 10,
    ES2024: 11,
    ES2025: 12,
    ESNext: 99,
    JSON: 100,
    Latest: 99,
    LatestStandard: 12,
  },
  SyntaxKind: {
    AmpersandAmpersandToken: 56,
    ArrowFunction: 220,
    AsteriskToken: 42,
    BarBarToken: 57,
    Constructor: 177,
    EqualsEqualsEqualsToken: 37,
    ExclamationEqualsEqualsToken: 38,
    ExclamationToken: 54,
    FunctionDeclaration: 263,
    FunctionExpression: 219,
    GetAccessor: 178,
    GreaterThanEqualsToken: 34,
    GreaterThanToken: 32,
    LessThanEqualsToken: 33,
    LessThanToken: 30,
    MethodDeclaration: 175,
    MinusToken: 41,
    PlusToken: 40,
    QuestionQuestionToken: 61,
    SetAccessor: 179,
    SlashToken: 44,
  },
};

function missingTypeScriptError(cause: unknown): Error {
  const message =
    `[openElement] Missing optional peer dependency "${PEER}". ` +
    'The build-time entries (@openelement/element/vite, @openelement/element/package, ' +
    '@openelement/router/vite) need TypeScript to compile TSX; pure runtime imports of ' +
    '@openelement/element do not. ' +
    `Install it in this project: ${INSTALL_COMMAND}.`;
  return cause === undefined ? new Error(message) : new Error(message, { cause });
}

let loadedTypeScript: TypeScriptApi | undefined;
let loadError: unknown;
try {
  loadedTypeScript = requirePeer(PEER) as TypeScriptApi;
} catch (error) {
  loadError = error;
}

function createMissingTypeScriptProxy(): TypeScriptApi {
  return new Proxy({} as TypeScriptApi, {
    get(_target, property: string | symbol): unknown {
      if (typeof property === 'string' && Object.hasOwn(STATIC_ENUMS, property)) {
        return STATIC_ENUMS[property as keyof typeof STATIC_ENUMS];
      }
      if (typeof property === 'symbol' || property === 'then') return undefined;
      throw missingTypeScriptError(loadError);
    },
  });
}

const typescript: TypeScriptApi = loadedTypeScript ?? createMissingTypeScriptProxy();

/**
 * Fail closed unless the optional `typescript` peer is installed. Build-time
 * entry points call this at the start of the operation so a missing peer is
 * reported with the install guidance even before any compiler module is used.
 */
export function assertTypeScriptAvailable(): TypeScriptApi {
  if (loadedTypeScript !== undefined) return loadedTypeScript;
  throw missingTypeScriptError(loadError);
}

export default typescript;
