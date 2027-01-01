/**
 * Single source of the site's error-code metadata.
 *
 * Runtime code catalogs come from `@openelement/element` and
 * `@openelement/router`. Compiler, codemod, component-package and CLI
 * diagnostics are not runtime error classes, so their stable codes are listed
 * here once and merged into the same canonical index. The `/errors/` page,
 * `reference-index.json` and `llms.txt` all read this module.
 */
import { errorCodes as elementErrors } from '@openelement/element';
import { errorCodes as routerErrors } from '@openelement/router';

export interface LocalizedText {
  readonly en: string;
  readonly zh: string;
}

/** Stable codes emitted outside the runtime error classes (compiler and CLI). */
export const EXTRA_ERROR_CODES: readonly string[] = [
  'CONFIG_INVALID',
  'CONFIG_UNKNOWN_KEY',
  'INVALID_FAIL_STATUS',
  'OEIR_DEFINED_ELEMENT_STYLES_UNSUPPORTED',
  'OEC9000',
  'OEC9007',
  'OEC9010',
  'OEC9011',
  'OEC9012',
  'OEC9013',
  'OEC9014',
  'OEC9017',
  'OEC9024',
  'OEC9026',
  'OEC9031',
  'OEC9032',
  'OEC9040',
  'OEC9041',
  'OEC9042',
  'OEC9043',
  'OEC9044',
  'OEC9045',
  'OEC9050',
  'OEC9051',
  'OEC9052',
  'OEC9053',
  'OEC9054',
  'OEC9055',
  'OEC9056',
  'OEC9057',
  'OEC9058',
  'OE_ADAPTER_INVALID',
  'OE_BUILD_DIAGNOSTICS_TRUNCATED',
  'OE_BUILD_EVIDENCE_REQUEST_TIME_MANIFEST_UNREADABLE',
  'OE_COMPILER_DIAGNOSTICS_TRUNCATED',
  'OE_COMPONENT_PACKAGE_BUILD_DECLARATION_CLOSURE',
  'OE_COMPONENT_PACKAGE_BUILD_DECLARATION_FAILED',
  'OE_COMPONENT_PACKAGE_BUILD_DEPENDENCY_UNDECLARED',
  'OE_COMPONENT_PACKAGE_BUILD_MANIFEST_REJECTED',
  'OE_COMPONENT_PACKAGE_BUILD_MODULE_REFUSED',
  'OE_COMPONENT_PACKAGE_BUILD_MODULE_UNREADABLE',
  'OE_COMPONENT_PACKAGE_BUILD_OUTPUT_EXISTS',
  'OE_COMPONENT_PACKAGE_BUILD_RUNTIME_IMPORT_UNSUPPORTED',
  'OE_COMPONENT_PACKAGE_BUILD_RUNTIME_UNRESOLVED',
  'OE_COMPONENT_PACKAGE_BUILD_SOURCE_MANIFEST_INVALID',
  'OE_COMPONENT_PACKAGE_BUILD_STAGING_INVALID',
  'OE_COMPONENT_PACKAGE_BUILD_STYLE_INVALID',
  'OE_COMPONENT_PACKAGE_BUILD_TAG_REQUIRED',
  'OE_CORS_CREDENTIALS_WILDCARD',
  'OE_CSP_INVALID_DIRECTIVE',
  'OE_CSP_INVALID_NONCE',
  'OE_CSRF_INVALID_ALLOWED_ORIGIN',
  'OE_DECLARED_TAG_MODULE_BOUND_EXCEEDED',
  'OE_DECLARED_TAG_SIDECAR_UNREADABLE',
  'OE_DOCTOR_COMPONENTS_DIR_MISSING',
  'OE_DOCTOR_CONFIG_INVALID',
  'OE_DOCTOR_CONFIG_NO_OPENELEMENT',
  'OE_DOCTOR_LIT_MISSING',
  'OE_DOCTOR_NODE_VERSION',
  'OE_DOCTOR_PACKAGE_MISSING',
  'OE_DOCTOR_PEER_MISSING',
  'OE_DOCTOR_VERSION_MISMATCH',
  'OE_DOCTOR_VITE_CONFIG_MISSING',
  'OE_EXPLAIN_LEDGER_INVALID',
  'OE_EXPLAIN_TARGET_NOT_FOUND',
  'OE_FORM_UNCOMPILED',
  'OE_ISLAND_METADATA_ERROR',
  'OE_MIDDLEWARE_MISSING_NEXT',
  'OE_MIDDLEWARE_NEXT_TWICE',
  'OE_MIGRATE_HYDRATE_CALLSITE',
  'OE_MIGRATE_HYDRATE_UNSUPPORTED',
  'OE_MIGRATE_SIDECAR_DELIVERY',
  'OE_MIGRATE_SIDECAR_FORM',
  'OE_MIGRATE_SIDECAR_INVALID',
  'OE_MIGRATE_SIDECAR_PROPERTIES',
  'OE_MIGRATE_SIDECAR_TAG',
  'OE_MODULE_WALK_ANALYSIS_FAILED',
  'OE_MODULE_WALK_SOURCE_UNREADABLE',
  'OE_RECIPE_MODULE_GRAPH_MODULE_BOUND_EXCEEDED',
  'OE_ROUTE_SCAN_AMBIGUOUS_PAGE_MODULE',
  'OE_ROUTE_SCAN_ERROR',
  'OE_ROUTE_SCAN_GENERATED_ELEMENT_PAGE_UNSUPPORTED',
  'OE_ROUTE_SCAN_UNCOMPILED_PAGE_FUNCTION',
  'OE_ROUTE_STYLE_MISSING_ASSET_URLS',
  'OE_ROUTE_STYLE_UNRESOLVED_IMPORT',
  'OE_ROUTE_STYLE_WALK_TRUNCATED',
  'OE_SERVER_CHILDREN_LENGTH_OVERFLOW',
  'OE_SERVER_TEXT_THENABLE',
  'OE_STATIC_SCAN_MODULE_BOUND_EXCEEDED',
];

/**
 * Permanently documented diagnostic anchors retained from earlier release
 * lines so existing error links keep resolving after the runtime catalog was
 * slimmed down. Codes still emitted by the current packages are also supplied
 * by the Element and Router catalogs above.
 */
const HISTORICAL_ERROR_CODES: readonly string[] = [
  'BOUNDARY_CAUGHT',
  'OE-MIGRATE-001',
  'OE-MIGRATE-002',
  'OE-ROUTE-001',
  'OE-ROUTE-002',
  'OE-ROUTE-003',
  'OE-ROUTE-004',
  'OE-ROUTE-005',
  'OE-ROUTE-006',
  'OE-ROUTE-007',
  'OE-ROUTE-008',
  'OE-ROUTE-009',
  'OE-ROUTE-010',
  'OEC9000',
  'OEC9007',
  'OEC9010',
  'OEC9011',
  'OEC9012',
  'OEC9013',
  'OEC9014',
  'OEC9017',
  'OEC9024',
  'OEC9026',
  'OEC9031',
  'OEC9032',
  'OEC9040',
  'OEC9041',
  'OEC9042',
  'OEC9043',
  'OEC9044',
  'OEC9045',
  'OEC9050',
  'OEC9051',
  'OEC9052',
  'OEC9053',
  'OEC9054',
  'OEC9055',
  'OEC9056',
  'OEC9057',
  'OEC9058',
  'OE_ADAPTER_HONO_LOAD_FAILED',
  'OE_ADAPTER_HONO_MISSING',
  'OE_ADAPTER_INVALID',
  'OE_ADAPTER_NATIVE_PEER_MISSING',
  'OE_BUILD_DIAGNOSTICS_TRUNCATED',
  'OE_BUILD_EVIDENCE_REQUEST_TIME_MANIFEST_UNREADABLE',
  'OE_CLAIM_DYNAMIC_NODE_IN_STATIC_REGION',
  'OE_CLAIM_ITEM_TEMPLATE_ANCHOR',
  'OE_CLAIM_PRE_UPGRADE_EVENTS_INVALID',
  'OE_CLIENT_ASSET_ENTRY_AMBIGUOUS',
  'OE_CLIENT_ASSET_ENTRY_MISSING',
  'OE_CLIENT_ASSET_ISLAND_IDENTITY_AMBIGUOUS',
  'OE_CLIENT_ASSET_ISLAND_TAG_DUPLICATE',
  'OE_CLIENT_ASSET_ISLAND_UNMAPPED',
  'OE_CLIENT_ASSET_MANIFEST_MALFORMED',
  'OE_CLIENT_ASSET_MANIFEST_READ',
  'OE_CLIENT_ASSET_STYLESHEET_MISSING',
  'OE_CLIENT_BUILD_BROWSER_ENTRY_NODE_BUILTIN',
  'OE_CLIENT_BUILD_BROWSER_ENTRY_SERVER_ONLY',
  'OE_CLIENT_BUILD_ELEMENT_RUNTIME_CHUNK_MISSING',
  'OE_CLIENT_BUILD_ELEMENT_RUNTIME_DUPLICATE_COPY',
  'OE_CLIENT_BUILD_ELEMENT_RUNTIME_IDENTITY_UNRESOLVED',
  'OE_CLIENT_BUILD_ENTRY_STATIC_GRAPH_REACHES_RUNTIME',
  'OE_CLIENT_BUILD_PACKAGE_IDENTITY_UNRESOLVED',
  'OE_CLIENT_BUILD_REACHABILITY_RESOLVER_MISSING',
  'OE_CLIENT_BUILD_STYLE_ASSET_UNREGISTERED',
  'OE_COMPILER_DIAGNOSTICS',
  'OE_COMPILER_DIAGNOSTICS_TRUNCATED',
  'OE_COMPILER_INVALID_SOURCE',
  'OE_COMPONENT_PACKAGE_BUILD_DECLARATION_CLOSURE',
  'OE_COMPONENT_PACKAGE_BUILD_DECLARATION_FAILED',
  'OE_COMPONENT_PACKAGE_BUILD_DEPENDENCY_UNDECLARED',
  'OE_COMPONENT_PACKAGE_BUILD_MANIFEST_REJECTED',
  'OE_COMPONENT_PACKAGE_BUILD_MODULE_REFUSED',
  'OE_COMPONENT_PACKAGE_BUILD_MODULE_UNREADABLE',
  'OE_COMPONENT_PACKAGE_BUILD_OUTPUT_EXISTS',
  'OE_COMPONENT_PACKAGE_BUILD_RUNTIME_IMPORT_UNSUPPORTED',
  'OE_COMPONENT_PACKAGE_BUILD_RUNTIME_UNRESOLVED',
  'OE_COMPONENT_PACKAGE_BUILD_SOURCE_MANIFEST_INVALID',
  'OE_COMPONENT_PACKAGE_BUILD_STAGING_INVALID',
  'OE_COMPONENT_PACKAGE_BUILD_STYLE_INVALID',
  'OE_COMPONENT_PACKAGE_BUILD_TAG_REQUIRED',
  'OE_COMPUTED_FACTORY_MISSING',
  'OE_COMPUTED_READONLY',
  'OE_CONTEXT_SERVICE_DISPOSED',
  'OE_CORS_CREDENTIALS_WILDCARD',
  'OE_CSP_INVALID_DIRECTIVE',
  'OE_CSP_INVALID_NONCE',
  'OE_CSRF_INVALID_ALLOWED_ORIGIN',
  'OE_DECLARED_TAG_MODULE_BOUND_EXCEEDED',
  'OE_DECLARED_TAG_SIDECAR_UNREADABLE',
  'OE_DELIVERY_EXPORT_NAMES',
  'OE_DELIVERY_MEDIA_QUERY',
  'OE_DELIVERY_TAGS',
  'OE_DELIVERY_TAG_CONFLICT',
  'OE_DESCRIPTOR_CORS',
  'OE_DESCRIPTOR_MIDDLEWARE_USE',
  'OE_DESCRIPTOR_MODULE_IMPORT',
  'OE_DESCRIPTOR_STREAM_LAYOUT',
  'OE_DESCRIPTOR_STREAM_RENDERER',
  'OE_DOCTOR_COMPONENTS_DIR_MISSING',
  'OE_DOCTOR_CONFIG_INVALID',
  'OE_DOCTOR_CONFIG_NO_OPENELEMENT',
  'OE_DOCTOR_LIT_MISSING',
  'OE_DOCTOR_NODE_VERSION',
  'OE_DOCTOR_PACKAGE_MISSING',
  'OE_DOCTOR_PEER_MISSING',
  'OE_DOCTOR_VERSION_MISMATCH',
  'OE_DOCTOR_VITE_CONFIG_MISSING',
  'OE_DOCUMENT_HEAD_INVALID',
  'OE_EACH_ITEM_NOT_A_RECORD',
  'OE_EACH_KEY_DUPLICATE',
  'OE_EACH_KEY_NOT_ROUND_TRIPPABLE',
  'OE_EXPLAIN_LEDGER_INVALID',
  'OE_EXPLAIN_TARGET_NOT_FOUND',
  'OE_FORM_UNCOMPILED',
  'OE_HANDLER_MISSING',
  'OE_INVALID_STRUCTURED_DATA',
  'OE_INVALID_TAG_NAME',
  'OE_ISLAND_DESCRIPTOR_SHAPE',
  'OE_ISLAND_ENTRY_EXPORT_NAME',
  'OE_ISLAND_ENTRY_MEDIA',
  'OE_ISLAND_ENTRY_MODULE_PATH',
  'OE_ISLAND_ENTRY_STRATEGY',
  'OE_ISLAND_ENTRY_TAG_NAME',
  'OE_ISLAND_EXPORT_NAMES',
  'OE_ISLAND_HYDRATE',
  'OE_ISLAND_METADATA_ERROR',
  'OE_ISLAND_STYLE_LANE_UNSUPPORTED',
  'OE_ISLAND_STYLE_SHADOW_UNWIRED',
  'OE_ISLAND_TAGS',
  'OE_JSX_OUTSIDE_COMPILER',
  'OE_KERNEL_ATTACH_SHADOW_REQUIRED',
  'OE_KERNEL_CLAIM_EXECUTOR_MISSING',
  'OE_KERNEL_DISPOSED',
  'OE_KERNEL_ROOT_NOT_OWNED',
  'OE_KERNEL_TAG_MISMATCH',
  'OE_MIDDLEWARE_MISSING_NEXT',
  'OE_MIDDLEWARE_NEXT_TWICE',
  'OE_MIGRATE_HYDRATE_CALLSITE',
  'OE_MIGRATE_HYDRATE_UNSUPPORTED',
  'OE_MIGRATE_SIDECAR_DELIVERY',
  'OE_MIGRATE_SIDECAR_FORM',
  'OE_MIGRATE_SIDECAR_INVALID',
  'OE_MIGRATE_SIDECAR_PROPERTIES',
  'OE_MIGRATE_SIDECAR_TAG',
  'OE_MODULE_WALK_ANALYSIS_FAILED',
  'OE_MODULE_WALK_SOURCE_UNREADABLE',
  'OE_PACKAGE_ADMISSION_DYNAMIC_UNPROVEN',
  'OE_PACKAGE_ADMISSION_DYNAMIC_UNRESOLVED',
  'OE_PACKAGE_ADMISSION_MANIFEST_LESS',
  'OE_PACKAGE_ADMISSION_MODULE_BOUND_EXCEEDED',
  'OE_PACKAGE_ADMISSION_MODULE_UNREADABLE',
  'OE_PACKAGE_ADMISSION_TAG_CONFLICT',
  'OE_PACKAGE_COMPONENT_MANIFEST_MISSING',
  'OE_PACKAGE_COMPONENT_STYLES_MISSING',
  'OE_PACKAGE_ISLAND_DELIVERY_WITHOUT_MEDIA',
  'OE_PACKAGE_ISLAND_MEDIA_WITHOUT_DELIVERY',
  'OE_PACKAGE_ISLAND_MODULE_MISSING',
  'OE_PACKAGE_ISLAND_PACKAGE_MISSING',
  'OE_PACKAGE_ISLAND_STYLES_SHAPE',
  'OE_PACKAGE_ISLAND_TAILWIND_SHAPE',
  'OE_PAGE_DESCRIPTOR_SHAPE',
  'OE_PAGE_FUNCTION_PROPS',
  'OE_PAGE_FUNCTION_RENDER',
  'OE_PAGE_RENDER_MODE',
  'OE_PARAMS_ATTRIBUTE_TOO_LARGE',
  'OE_PRESET_STYLE_DIALECT_UNSUPPORTED',
  'OE_PRESET_TAILWIND_REQUIRED_DISABLED',
  'OE_PRESET_TAILWIND_SOURCE_UNRESOLVED',
  'OE_PRESET_TAILWIND_UNRESOLVABLE',
  'OE_PROGRAM_INVALID',
  'OE_PROGRAM_INVALID_SLOT',
  'OE_PROGRAM_INVALID_SOURCE_SEGMENT',
  'OE_PROGRAM_MISSING',
  'OE_PROGRAM_NON_NUMERIC_CONDITION',
  'OE_PROGRAM_NOT_SERIALIZABLE',
  'OE_RECIPE_MODULE_GRAPH_MODULE_BOUND_EXCEEDED',
  'OE_RENDERER_DEPTH_BOUND',
  'OE_RENDERER_TAG_INVALID',
  'OE_RENDERER_TAG_UNREGISTERED',
  'OE_ROUTE_SCAN_AMBIGUOUS_PAGE_MODULE',
  'OE_ROUTE_SCAN_DOCUMENT_STYLE_LINKS_INCOMPLETE',
  'OE_ROUTE_SCAN_EQUIVALENT_FILES',
  'OE_ROUTE_SCAN_ERROR',
  'OE_ROUTE_SCAN_GENERATED_ELEMENT_PAGE_UNSUPPORTED',
  'OE_ROUTE_SCAN_TAG_SHADOW',
  'OE_ROUTE_SCAN_UNCOMPILED_PAGE_FUNCTION',
  'OE_ROUTE_SCAN_VAR_NAME_COLLISION',
  'OE_ROUTE_STYLE_MISSING_ASSET_URLS',
  'OE_ROUTE_STYLE_UNRESOLVED_IMPORT',
  'OE_ROUTE_STYLE_WALK_TRUNCATED',
  'OE_RUNTIME_BLOCK_BUILDERS_MISSING',
  'OE_RUNTIME_CLAIM_RECOVERED',
  'OE_RUNTIME_CLAIM_RECOVERY_FAILED',
  'OE_RUNTIME_FIXED_PART_AS_ANCHOR',
  'OE_RUNTIME_FRESH_ROOT_NOT_EMPTY',
  'OE_RUNTIME_HOST_HANDLER_MISSING',
  'OE_RUNTIME_HOST_REF_MISSING',
  'OE_RUNTIME_HOST_SIGNAL_MISSING',
  'OE_RUNTIME_ITEM_SLOT_OUTSIDE_REGION',
  'OE_RUNTIME_ITEM_SLOT_WITHOUT_DOCUMENT',
  'OE_RUNTIME_ITEM_SLOT_WITHOUT_REGION',
  'OE_RUNTIME_LEAF_CLAIM_UNAVAILABLE',
  'OE_RUNTIME_LIST_VALUE_NOT_ARRAY',
  'OE_RUNTIME_PART_MISSING',
  'OE_RUNTIME_PATH_NOT_ELEMENT',
  'OE_RUNTIME_PATH_UNRESOLVED',
  'OE_RUNTIME_ROOT_WITHOUT_DOCUMENT',
  'OE_RUNTIME_SERIALIZED_ANCHOR_MISSING',
  'OE_RUNTIME_STATIC_RANGE_MISMATCH',
  'OE_RUNTIME_SUBSCRIPTION_INVALID',
  'OE_SCAN_CEM_DETECTION_UNAVAILABLE',
  'OE_SCAN_CEM_MANIFEST_SKIPPED',
  'OE_SCAN_FOREIGN_TAG_MODULE_UNREADABLE',
  'OE_SCAN_FOREIGN_TAG_UNAVAILABLE',
  'OE_SCAN_ROUTES_DIR_MISSING',
  'OE_SCAN_ROUTE_FILE_VANISHED',
  'OE_SCAN_ROUTE_MODULE_UNREADABLE',
  'OE_SCAN_ROUTE_TAG_NAME_MISSING',
  'OE_SERVER_CHILDREN_LENGTH_OVERFLOW',
  'OE_SERVER_SINK_REFUSED',
  'OE_SERVER_TEXT_THENABLE',
  'OE_SSG_APP_MISSING',
  'OE_SSG_CSP_META_UNSUPPORTED',
  'OE_SSG_HYGIENE_ARTIFACT_REMOVE_FAILED',
  'OE_SSG_HYGIENE_ASSETS_LIST_FAILED',
  'OE_SSG_HYGIENE_PASS_FAILED',
  'OE_SSG_OUTPUT_MANIFEST_INVALID',
  'OE_SSG_PARAM_MISSING',
  'OE_SSG_PARAM_UNSAFE',
  'OE_SSG_PRERENDER_PATH_ESCAPED',
  'OE_SSG_RENDER_FAILED',
  'OE_SSG_RENDER_STATUS',
  'OE_SSG_ROUTE_INFO_EMPTY',
  'OE_SSG_ROUTE_INFO_MISSING',
  'OE_SSG_STATIC_NON_200',
  'OE_SSR_COMPOSITION_DEPTH',
  'OE_STATIC_SCAN_MODULE_BOUND_EXCEEDED',
  'OE_STREAM_BUDGET_EXCEEDED',
  'OE_STREAM_FIELD_INVALID',
  'OE_STREAM_MANIFEST_MALFORMED',
  'OE_STREAM_MANIFEST_MISMATCH',
  'OE_STREAM_PENDING_READ',
  'OE_STREAM_RESERVED_PROPERTY',
  'OE_STREAM_TYPE_MISMATCH',
  'OE_STREAM_UNKNOWN_FIELD',
  'OE_STREAM_VALUE_NOT_SERIALIZABLE',
  'OE_STYLES_ADOPTED_STYLES_UNSUPPORTED',
  'OE_STYLES_INVALID_HREF',
  'OE_STYLES_SHEET_LOAD_FAILED',
  'OE_STYLES_SHEET_RULES_UNREADABLE',
  'OE_UNSAFE_ATTRIBUTE_NAME',
  'OE_UNSAFE_META_ATTRIBUTE',
  'OE_UNSAFE_URL_SINK',
  'OE_UNTRUSTED_HTML_SINK',
  'OPEN_ELEMENT_COMPILED_CLAIM_MISMATCH',
  'OPEN_ELEMENT_COMPILED_PROGRAM_INVALID',
  'RENDER_ERROR',
  'SSR_DOM_ACCESS_UNSUPPORTED',
  'SSR_RENDER_ERROR',
  'UNKNOWN',
];

export type ErrorFamilyId =
  | 'compiler'
  | 'route'
  | 'migrate'
  | 'forms'
  | 'package'
  | 'cli'
  | 'config'
  | 'build'
  | 'ssg'
  | 'island'
  | 'client'
  | 'runtime'
  | 'stream';

export interface ErrorFamily {
  readonly id: ErrorFamilyId;
  readonly codePrefix: string;
  readonly title: LocalizedText;
  readonly summary: LocalizedText;
  readonly cause: LocalizedText;
  readonly fix: LocalizedText;
  /** Site-relative guide paths or absolute documentation URLs. */
  readonly guides: readonly string[];
}

export interface ErrorDetail {
  readonly cause?: LocalizedText;
  readonly fix?: LocalizedText;
  readonly before?: string;
  readonly after?: string;
  readonly guides?: readonly string[];
}

const MIGRATION_GUIDE =
  'https://github.com/open-element/openelement/blob/main/docs/architecture/beta4-migration.md';

export const ERROR_FAMILIES: readonly ErrorFamily[] = [
  {
    id: 'compiler',
    codePrefix: 'OEC / compiler',
    title: { en: 'Compiler & authoring diagnostics', zh: '编译器与作者诊断' },
    summary: {
      en: 'Build-time diagnostics from the TSX compiler (OEC9000–OEC9058) and the authoring/runtime facade: component grammar, tiered global allowlist, liveness inference, props serialization, deterministic tags, native DSD roots and security sinks.',
      zh: 'TSX 编译器（OEC9000–OEC9058）与作者/运行时门面的构建期诊断：组件语法、分级全局白名单、存活推断、props 序列化、确定性标签、原生 DSD 根与安全接收点。',
    },
    cause: {
      en: 'Source uses syntax outside the admitted TSX component model, reads a browser-only DOM global in SSR setup/render, uses deprecated Beta 3 authoring (sidecar or hand-written island tag), or violates a security/serialization boundary.',
      zh: '源码使用了受支持 TSX 组件模型之外的语法、在 SSR 初始化或渲染阶段读取浏览器 DOM 全局、使用已弃用的 Beta 3 写法（sidecar 或手写交互岛标签），或触碰安全/序列化边界。',
    },
    fix: {
      en: 'Read the located `code`, `reason` and `fix`; move DOM globals into client-only scopes (`effect`, `onConnect`, event handlers), run `oe migrate beta4` for Beta 3 syntax, and follow the Beta 4 authoring contract.',
      zh: '查看带位置的 `code`、`reason` 与 `fix`；把 DOM 全局移入客户端作用域（`effect`、`onConnect`、事件处理器），对 Beta 3 写法运行 `oe migrate beta4`，并遵循 Beta 4 作者契约。',
    },
    guides: ['/core/components/', '/guides/security/', MIGRATION_GUIDE],
  },
  {
    id: 'route',
    codePrefix: 'OE-ROUTE',
    title: { en: 'File-route authoring', zh: '文件路由作者诊断' },
    summary: {
      en: 'Contract errors in `app/routes` module exports and page metadata: default export, `head`, `action`/`actions`, `staticPaths`, `render`, `_error.tsx`, middleware placement and conflicting route files.',
      zh: '`app/routes` 模块导出与页面元数据契约错误：默认导出、`head`、`action`/`actions`、`staticPaths`、`render`、`_error.tsx`、中间件位置与路由文件冲突。',
    },
    cause: {
      en: 'A route file is missing a required export, combines exports the router cannot honor, or a page `head` field violates the structured head contract.',
      zh: '路由文件缺少必需导出、组合了路由器无法同时支持的导出，或页面 `head` 字段违反结构化 head 契约。',
    },
    fix: {
      en: 'Match the route convention: default-export pages, keep `action` and `actions` exclusive, declare `render` locally, export `staticPaths` for static dynamic routes, and keep middleware on request-time routes or `app/middleware.ts`.',
      zh: '按路由约定修正：页面默认导出函数，`action` 与 `actions` 互斥，本地声明 `render`，静态动态路由导出 `staticPaths`，中间件只放在请求时路由或 `app/middleware.ts`。',
    },
    guides: ['/core/routing/'],
  },
  {
    id: 'migrate',
    codePrefix: 'OE-MIGRATE',
    title: { en: 'Migration & Beta 4 codemod', zh: '迁移与 Beta 4 代码重写' },
    summary: {
      en: '`oe migrate beta4` report entries and historical file-layout diagnostics that rewrite Beta 3 authoring to Beta 4.',
      zh: '`oe migrate beta4` 报告项与历史文件布局诊断，用于把 Beta 3 写法迁移到 Beta 4。',
    },
    cause: {
      en: 'A Beta 3 sidecar, hand-written live tag, redundant `globalThis.` prefix or historical route layout was encountered, or the codemod could not encode a non-default semantic automatically.',
      zh: '遇到 Beta 3 sidecar、手写交互岛标签、多余 `globalThis.` 前缀或历史路由布局，或代码重写无法自动编码某个非默认语义。',
    },
    fix: {
      en: 'Run `oe migrate beta4 --dry-run`, apply with `oe migrate beta4`, and resolve every `// TODO(openelement beta4): ...` entry. Historical `_app`/`_404`/`_500`/`_middleware` files move to `app/layout.tsx`, `app/routes/404.tsx`, `_error.tsx` and `app/middleware.ts`; `app/islands/` moves to `app/components/`.',
      zh: '先运行 `oe migrate beta4 --dry-run` 检查，再执行 `oe migrate beta4`，并处理残留的 `// TODO(openelement beta4): ...`。历史 `_app`/`_404`/`_500`/`_middleware` 文件迁移到 `app/layout.tsx`、`app/routes/404.tsx`、`_error.tsx` 与 `app/middleware.ts`；`app/islands/` 迁移到 `app/components/`。',
    },
    guides: ['/guides/cli-and-config/', MIGRATION_GUIDE],
  },
  {
    id: 'forms',
    codePrefix: 'OE_FORM / OE_CSRF',
    title: { en: 'Forms & CSRF', zh: '表单与 CSRF' },
    summary: {
      en: 'Form action and CSRF origin-policy diagnostics: `Form` compilation, `fail()` status contract, and the trusted-origin allowlist.',
      zh: '表单 action 与 CSRF 来源策略诊断：`Form` 编译、`fail()` 状态契约与可信来源白名单。',
    },
    cause: {
      en: '`<Form>` was called without compilation, `fail()` received a status outside 400–499, or `csrf.allowedOrigins` / `OPEN_ELEMENT_CSRF_ALLOWED_ORIGINS` contains a non-canonical origin such as `*`, `null`, a path or credentials.',
      zh: '`<Form>` 未经过编译就被调用、`fail()` 传入 400–499 之外的状态码，或 `csrf.allowedOrigins` / `OPEN_ELEMENT_CSRF_ALLOWED_ORIGINS` 含 `*`、`null`、带路径或凭据等非规范来源。',
    },
    fix: {
      en: 'Render `<Form>` as JSX in a route processed by the openElement plugin, return `fail(4xx, data)` for expected validation failures, and configure bare `scheme://host[:port]` origins only.',
      zh: '在经 openElement 插件处理的路由 JSX 中渲染 `<Form>`，预期校验失败返回 `fail(4xx, data)`，可信来源只写裸 `scheme://host[:port]`。',
    },
    guides: ['/guides/forms/', '/guides/security/'],
  },
  {
    id: 'package',
    codePrefix: 'OE_COMPONENT_PACKAGE_BUILD / OE_PACKAGE',
    title: { en: 'Component packages & package admission', zh: '组件包与包准入' },
    summary: {
      en: 'Component-package producer and consumer diagnostics (`@openelement/element/package`, `packageIslands`): source manifest, styles, declarations, ABI and explicit public tags.',
      zh: '组件包生产方与消费方诊断（`@openelement/element/package`、`packageIslands`）：源码清单、样式、声明、ABI 与显式公开标签。',
    },
    cause: {
      en: 'A publishable component package has an invalid source manifest, relative runtime import, undeclared dependency, invalid stylesheet reference, declaration/staging error, missing package tag, or malformed consumer manifest.',
      zh: '可发布组件包存在非法源码清单、相对运行时导入、未声明依赖、非法样式引用、声明/暂存错误、缺少包标签或消费方清单无效。',
    },
    fix: {
      en: 'Keep package components self-contained leaf modules, declare every bare dependency, use data URLs/fragments/host-supplied URLs in CSS, emit declarations, and give every live module an explicit public `tag` via Layer-2 `defineElement`.',
      zh: '让包组件保持自包含叶子模块、声明所有裸包依赖、CSS 只用 data URL/片段/宿主提供 URL、输出类型声明，并通过 Layer-2 `defineElement` 给每个 live 模块显式公开 `tag`。',
    },
    guides: ['/guides/interop/', '/core/components/'],
  },
  {
    id: 'cli',
    codePrefix: 'OE_DOCTOR / OE_EXPLAIN / OE_SCAN',
    title: { en: 'CLI, doctor, explain & project scan', zh: 'CLI、doctor、explain 与项目扫描' },
    summary: {
      en: '`oe doctor`, `oe explain`, project route/component scan and serve-mode diagnostics, plus workspace anchor lookup.',
      zh: '`oe doctor`、`oe explain`、项目路由/组件扫描、serve 模式诊断与工作区锚点查找。',
    },
    cause: {
      en: 'The CLI could not find an expected file, target or valid build ledger; the project is missing its routes directory or OpenElement config; installed package/peer versions are misaligned; or a serve mode/flag is invalid.',
      zh: 'CLI 找不到预期文件、目标或有效构建账本；项目缺少 routes 目录或 OpenElement 配置；安装的包/peer 版本不一致；或 serve 模式/参数非法。',
    },
    fix: {
      en: 'Follow the reported location and fix: create `app/routes`, add `openElement()` to `vite.config.ts`, align `@openelement/element` and `@openelement/router` versions, run `oe build`, or pass an existing file/route to `oe explain`.',
      zh: '按报告的位置与修复建议处理：创建 `app/routes`、在 `vite.config.ts` 添加 `openElement()`、对齐 `@openelement/element` 与 `@openelement/router` 版本、运行 `oe build`，或给 `oe explain` 传入存在的文件/路由。',
    },
    guides: ['/guides/cli-and-config/'],
  },
  {
    id: 'config',
    codePrefix: 'CONFIG / OE_CSP / OE_CORS',
    title: { en: 'Configuration, middleware & adapters', zh: '配置、中间件与适配器' },
    summary: {
      en: '`openElement()` option validation, CORS/CSP/middleware setup, generated descriptors, presets and host adapters.',
      zh: '`openElement()` 选项校验、CORS/CSP/中间件设置、生成描述符、预设与宿主适配器。',
    },
    cause: {
      en: '`vite.config.ts` passed an unknown option or wrong value type, configured CORS/CSP/middleware unsafely or with invalid values, or an adapter/preset/descriptor input is invalid.',
      zh: '`vite.config.ts` 传入未知选项或错误值类型、CORS/CSP/中间件配置不安全或取值非法，或适配器/预设/描述符输入无效。',
    },
    fix: {
      en: 'Check `openElement()` against the CLI & configuration guide: unknown keys fail closed, CORS wildcards cannot combine with credentials, CSP needs valid directives/nonces, middleware must call `next()` exactly once, and adapters require their peer dependencies.',
      zh: '对照 CLI 与配置指南检查 `openElement()`：未知键 fail closed、CORS 通配符不能与凭据同用、CSP 需合法指令/nonce、中间件必须恰好调用一次 `next()`，适配器需安装 peer 依赖。',
    },
    guides: ['/guides/cli-and-config/', '/guides/security/'],
  },
  {
    id: 'build',
    codePrefix: 'OE_BUILD / OE_ROUTE_SCAN',
    title: { en: 'Build pipeline & code scanning', zh: '构建管线与代码扫描' },
    summary: {
      en: 'Build-time descriptor, page/document/renderer seam, static/module scan, style-edge and diagnostics-report diagnostics.',
      zh: '构建期描述符、页面/文档/渲染器接缝、静态/模块扫描、样式边与诊断报告诊断。',
    },
    cause: {
      en: 'The build could not read or analyze a module/style/route, hit a static-scan bound, produced an invalid generated entry descriptor, page/head document or renderer target, or truncated its diagnostics report.',
      zh: '构建无法读取或分析模块/样式/路由、触及静态扫描上限、生成无效入口描述符/页面 head/渲染器目标，或诊断报告被截断。',
    },
    fix: {
      en: 'Fix the named file or config (unreadable path, invalid page head, unsupported renderer/tag, oversized module graph), split very large modules, and re-run `oe build --diagnostics=json`.',
      zh: '修复被指出的文件或配置（不可读路径、非法页面 head、不支持的渲染器/标签、过大的模块图），必要时拆分大模块，再运行 `oe build --diagnostics=json`。',
    },
    guides: ['/guides/cli-and-config/', '/guides/deployment/'],
  },
  {
    id: 'ssg',
    codePrefix: 'OE_SSG',
    title: { en: 'Static generation & post-processing', zh: '静态生成与后处理' },
    summary: {
      en: 'SSG route enumeration, static render status, CSP meta delivery, output hygiene and publish-manifest diagnostics.',
      zh: 'SSG 路由枚举、静态渲染状态、CSP meta 交付、输出清理与发布清单诊断。',
    },
    cause: {
      en: 'Static prerendering found no routes/app or failed to render a route (non-200, unsafe params or path escape), an SSG CSP meta request used unsupported directives (`frame-ancestors`, `report-uri`, `reportOnly`), or output cleanup failed.',
      zh: '静态预渲染找不到路由/应用、渲染路由失败（非 200、不安全参数或路径越界）、SSG CSP meta 请求含不支持的指令（`frame-ancestors`、`report-uri`、`reportOnly`），或输出清理失败。',
    },
    fix: {
      en: 'Ensure the SSR entry exports `routeInfo` and a default app, return 200 for prerendered routes, move full CSP headers (including `frame-ancestors`) to host-level `_headers` for static sites, and keep the output directory writable.',
      zh: '确保 SSR 入口导出 `routeInfo` 与默认应用、预渲染路由返回 200、静态站点的完整 CSP 头（含 `frame-ancestors`）放到宿主 `_headers`，并保持输出目录可写。',
    },
    guides: ['/guides/deployment/', '/guides/security/'],
  },
  {
    id: 'island',
    codePrefix: 'OE_ISLAND / OE_DELIVERY',
    title: { en: 'Island delivery & manifest metadata', zh: '交互岛交付与清单元数据' },
    summary: {
      en: 'Island delivery strategies, tags/export names, hydration/media agreement, declared styles and island metadata validation.',
      zh: '交互岛交付策略、标签/导出名、水合与 media 约定、声明样式与交互岛元数据校验。',
    },
    cause: {
      en: 'An island declaration has an invalid tag list, export map or hydrate/media combination, declares shadow styles that cannot be wired, or its package/delivery metadata is malformed.',
      zh: '交互岛声明含非法标签列表、导出映射或水合与 media 组合，声明了无法接线的 shadow 样式，或包/交付元数据格式错误。',
    },
    fix: {
      en: 'Use zero-config components with call-site hydration (`load`/`idle`/`visible`/`only`) and ESM CSS imports. For declarations, keep `media` paired with `hydrate: "media"`, avoid duplicate tags, and run `oe migrate beta4` for Beta 3 sidecars.',
      zh: '使用零配置组件并在调用点写水合（`load`/`idle`/`visible`/`only`）与 ESM CSS 导入。声明中 `media` 必须配对 `hydrate: "media"`、避免重复标签，Beta 3 sidecar 请运行 `oe migrate beta4`。',
    },
    guides: ['/core/components/', '/guides/styling/'],
  },
  {
    id: 'client',
    codePrefix: 'OE_CLIENT',
    title: { en: 'Client build & asset manifest', zh: '客户端构建与资源清单' },
    summary: {
      en: 'Client island entry generation, chunk identity, browser-entry boundaries, asset manifests and style asset registration.',
      zh: '客户端交互岛入口生成、分块身份、浏览器入口边界、资源清单与样式资源注册。',
    },
    cause: {
      en: 'A client island chunk or asset cannot be mapped to a unique identity, a browser entry imports a Node builtin or server-only module, a package identity is unresolved, or the client asset manifest is missing or malformed.',
      zh: '客户端交互岛分块或资源无法映射到唯一身份、浏览器入口导入了 Node 内置或仅服务端模块、包身份无法解析，或客户端资源清单缺失/格式错误。',
    },
    fix: {
      en: 'Keep browser entry graphs free of server-only imports, give every island/package a unique tag and module identity, run a clean `oe build`, and rebuild after changing package manifests.',
      zh: '保持浏览器入口图不含仅服务端导入、为每个交互岛/包提供唯一标签与模块身份、重新执行干净的 `oe build`，并在修改包清单后重新构建。',
    },
    guides: ['/guides/deployment/', '/core/components/'],
  },
  {
    id: 'runtime',
    codePrefix: 'OE_RUNTIME / OE_CLAIM / OE_KERNEL',
    title: { en: 'Compiled runtime, claim, kernel & styles', zh: '编译运行时、claim、内核与样式' },
    summary: {
      en: 'Runtime invariants after hydration: DOM claim/range matching, signal/part binding, keyed lists, kernel lifecycle, context service disposal and adopted stylesheet loading.',
      zh: '水合后的运行时约束：DOM claim/范围匹配、signal/part 绑定、keyed 列表、内核生命周期、上下文服务销毁与 adopted 样式表加载。',
    },
    cause: {
      en: 'The browser DOM diverged from the server-rendered compiled template (tampered markup, wrong host tag/root, extra or missing nodes), a runtime binding/handler/ref/signal is missing, a keyed list key is unstable or duplicated, or a stylesheet could not be adopted or loaded.',
      zh: '浏览器 DOM 与服务端渲染的编译模板不一致（标记被篡改、宿主标签/根错误、节点增减）、运行时绑定/处理器/ref/signal 缺失、keyed 列表键不稳定或重复，或样式表无法 adopt/加载。',
    },
    fix: {
      en: 'Do not mutate server-rendered DOM before upgrade; keep compiled markup and host tag/root in sync; use stable list keys and serializable data; ensure stylesheet hrefs are site-absolute or http(s) and loadable. A recoverable claim mismatch emits `OE_RUNTIME_CLAIM_RECOVERED` once when the lazy recovery chunk repairs the subtree.',
      zh: '升级前不要改写服务端 DOM；保持编译标记与宿主标签/根一致；使用稳定列表键与可序列化数据；确保样式表 href 为站内绝对路径或 http(s) 且可加载。可恢复的 claim 错位由懒加载恢复分块修复时会记录一次 `OE_RUNTIME_CLAIM_RECOVERED`。',
    },
    guides: ['/core/components/', '/guides/styling/'],
  },
  {
    id: 'stream',
    codePrefix: 'OE_STREAM',
    title: { en: 'Streaming SSR protocol', zh: '流式 SSR 协议' },
    summary: {
      en: 'Stream-frame budget, field/type validation, manifest matching and serializable payload rules for streamed server rendering.',
      zh: '流式服务端渲染的帧预算、字段/类型校验、清单匹配与可序列化载荷规则。',
    },
    cause: {
      en: 'A streamed SSR frame exceeded its byte/entry budget, carried an unknown, invalid, reserved or unsupported field or non-serializable value, mismatched its manifest, or left a pending read unconsumed.',
      zh: '流式 SSR 帧超出字节/条目预算、携带未知/非法/保留/不支持字段或不可序列化值、与清单不匹配，或挂起读取未被消费。',
    },
    fix: {
      en: 'Keep streamed payloads plain serializable JSON-shaped data, respect the stream manifest and frame budget, and always consume pending stream reads.',
      zh: '流式载荷只使用可序列化 JSON 形态数据、遵守流清单与帧预算，并始终消费挂起的流读取。',
    },
    guides: ['/guides/deployment/'],
  },
];

export const ERROR_FAMILY_BY_ID: ReadonlyMap<ErrorFamilyId, ErrorFamily> = new Map(
  ERROR_FAMILIES.map((family) => [family.id, family]),
);

/** The canonical, sorted list of every documented error and diagnostic code. */
export function allErrorCodes(): readonly string[] {
  return [
    ...new Set([
      ...elementErrors,
      ...routerErrors,
      ...EXTRA_ERROR_CODES,
      ...HISTORICAL_ERROR_CODES,
      ...Object.keys(ERROR_DETAILS),
    ]),
  ].sort();
}

/** Assign one code to its single documentation family. */
export function errorFamily(code: string): ErrorFamilyId {
  if (code.startsWith('OEC')) return 'compiler';
  if (code.startsWith('OE-ROUTE') || code === 'OE_DOCUMENT_HEAD_INVALID') return 'route';
  if (code.startsWith('OE-MIGRATE') || code.startsWith('OE_MIGRATE')) return 'migrate';
  if (code.startsWith('OE_CSRF') || code.startsWith('OE_FORM') || code === 'INVALID_FAIL_STATUS') {
    return 'forms';
  }
  if (code.startsWith('OE_COMPONENT_PACKAGE_BUILD') || code.startsWith('OE_PACKAGE')) {
    return 'package';
  }
  if (
    code.startsWith('OE_DOCTOR') ||
    code.startsWith('OE_EXPLAIN') ||
    code.startsWith('OE_SCAN') ||
    code === 'OE_SERVE_MODE' ||
    code === 'OE_WORKSPACE_ANCHOR_LOOKUP_FAILED'
  ) {
    return 'cli';
  }
  if (
    code.startsWith('CONFIG_') ||
    code.startsWith('OE_CORS') ||
    code.startsWith('OE_CSP') ||
    code.startsWith('OE_MIDDLEWARE') ||
    code.startsWith('OE_ADAPTER') ||
    code.startsWith('OE_PRESET') ||
    code.startsWith('OE_DESCRIPTOR')
  ) {
    return 'config';
  }
  if (
    code.startsWith('OE_BUILD') ||
    code.startsWith('OE_DECLARED_TAG') ||
    code.startsWith('OE_MODULE_WALK') ||
    code.startsWith('OE_RECIPE_MODULE_GRAPH') ||
    code.startsWith('OE_ROUTE_SCAN') ||
    code.startsWith('OE_ROUTE_STYLE') ||
    code.startsWith('OE_STATIC_SCAN') ||
    code.startsWith('OE_PAGE') ||
    code.startsWith('OE_RENDERER')
  ) {
    return 'build';
  }
  if (code.startsWith('OE_SSG')) return 'ssg';
  if (code.startsWith('OE_ISLAND') || code.startsWith('OE_DELIVERY')) return 'island';
  if (code.startsWith('OE_CLIENT')) return 'client';
  if (code.startsWith('OE_STREAM')) return 'stream';
  if (
    code.startsWith('OE_RUNTIME') ||
    code.startsWith('OE_CLAIM') ||
    code.startsWith('OE_EACH') ||
    code.startsWith('OE_PROGRAM') ||
    code.startsWith('OE_KERNEL') ||
    code.startsWith('OE_CONTEXT') ||
    code.startsWith('OE_STYLES')
  ) {
    return 'runtime';
  }
  return 'compiler';
}

/** Group an arbitrary code list into the ordered family sections. */
export function codesByFamily(
  codes: readonly string[] = allErrorCodes(),
): readonly { family: ErrorFamily; codes: string[] }[] {
  const grouped = new Map<ErrorFamilyId, string[]>();
  for (const code of [...new Set(codes)].sort()) {
    const id = errorFamily(code);
    const list = grouped.get(id) ?? [];
    list.push(code);
    grouped.set(id, list);
  }
  return ERROR_FAMILIES.filter((family) => grouped.has(family.id)).map((family) => ({
    family,
    codes: grouped.get(family.id) ?? [],
  }));
}

/** High-frequency codes with bespoke Cause and Before/After examples. */
export const ERROR_DETAILS: Readonly<Record<string, ErrorDetail>> = {
  OEC9043: {
    cause: {
      en: 'A Tier-2 browser/DOM global (`window`, `document`, `localStorage`, `setInterval`, …) was read during component setup or SSR render, where no browser exists.',
      zh: '在组件初始化或 SSR 渲染阶段读取了 Tier-2 浏览器 DOM 全局（`window`、`document`、`localStorage`、`setInterval` 等），此时浏览器并不存在。',
    },
    fix: {
      en: 'Read the DOM only inside client-only scopes (`effect`, `onConnect`, `onDispose`, `ref` callback or JSX event handlers). Use the bare global name there — no `globalThis.` prefix is needed.',
      zh: '只在客户端作用域（`effect`、`onConnect`、`onDispose`、`ref` 回调或 JSX 事件处理器）中读取 DOM，并直接写全局名，无需 `globalThis.` 前缀。',
    },
    before: `export default function BadWidth() {
  // Tier 2 DOM global read during SSR setup.
  const width = signal(window.innerWidth);
  return <span>{width.value}</span>;
}`,
    after: `export default function GoodWidth() {
  const width = signal(0);
  effect(() => {
    width.value = window.innerWidth;
    const onResize = () => (width.value = window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  });
  return <span>{width.value}</span>;
}`,
  },
  OEC9050: {
    cause: {
      en: 'The compiler cannot prove liveness statically because a JSX element spreads an unknown object or uses a dynamic tag expression.',
      zh: 'JSX 元素展开了未知对象或使用动态标签表达式，编译器无法静态证明其存活状态。',
    },
    fix: {
      en: 'Write attributes explicitly, spread the typed `props` parameter, or spread a component-local object literal with static keys; keep tag names static.',
      zh: '显式写出属性、展开带类型的 `props` 参数，或展开组件本地且键为静态字面量的对象；保持标签名静态。',
    },
    before: `export default function BadButton(props: Record<string, unknown>) {
  const count = signal(0);
  return <button {...props} onClick={() => count.value++}>{count.value}</button>;
}`,
    after: `export default function GoodButton({ label = 'Count' }: { label?: string }) {
  const count = signal(0);
  return <button type="button" onClick={() => count.value++}>{label}: {count.value}</button>;
}`,
  },
  OEC9051: {
    cause: {
      en: 'The component still uses the Beta 3 `export const openElement = { ... }` sidecar, which is deprecated in Beta 4 and kept only for the dual-track window.',
      zh: '组件仍使用 Beta 3 的 `export const openElement = { ... }` sidecar，它在 Beta 4 已弃用，只在双轨兼容窗口内保留。',
    },
    fix: {
      en: 'Remove the sidecar, import CSS with ESM, return `<template shadowrootmode>` for Shadow DOM, and pass `hydrate` at the JSX call site. Run `oe migrate beta4` to rewrite it automatically.',
      zh: '删除 sidecar，用 ESM 导入 CSS、以 `<template shadowrootmode>` 作为 Shadow DOM 根，并在 JSX 调用点传 `hydrate`；也可以运行 `oe migrate beta4` 自动完成迁移。',
    },
    before: `// app/components/counter.tsx
export const openElement = { root: 'shadow', hydrate: 'idle', styles: ['./counter.css'] };
export default function Counter() {
  const count = signal(0);
  return <button onClick={() => count.value++}>{count.value}</button>;
}`,
    after: `// app/components/counter.tsx
import './counter.css';
export default function Counter() {
  const count = signal(0);
  return (
    <template shadowrootmode="open">
      <button onClick={() => count.value++}>{count.value}</button>
    </template>
  );
}
// app/routes/index.tsx
<Counter hydrate="idle" />`,
  },
  OEC9052: {
    cause: {
      en: 'A `<template>` root declares a `shadowrootmode` that is not the static literal `open` or `closed`.',
      zh: '`<template>` 根声明的 `shadowrootmode` 不是静态字面量 `open` 或 `closed`。',
    },
    fix: {
      en: 'Write `<template shadowrootmode="open">` or `<template shadowrootmode="closed">` literally as the component root.',
      zh: '在组件根部直接写静态字面量 `<template shadowrootmode="open">` 或 `<template shadowrootmode="closed">`。',
    },
    before: `const mode = 'open';
export default function BadHost() {
  return <template shadowrootmode={mode}><slot /></template>;
}`,
    after: `export default function GoodHost() {
  return <template shadowrootmode="open"><slot /></template>;
}`,
  },
  OEC9053: {
    cause: {
      en: 'A live component declares a user prop named `hydrate`. `hydrate` is reserved by the compiler for the call-site hydration strategy.',
      zh: 'live 组件声明了名为 `hydrate` 的用户 prop；`hydrate` 是编译器保留的调用点水合策略属性。',
    },
    fix: {
      en: 'Rename the user prop to a domain-specific name (for example `initialMode`) and keep `hydrate="idle"` only on the JSX call site.',
      zh: '把用户 prop 改成领域相关名称（例如 `initialMode`），只在 JSX 调用点写 `hydrate="idle"`。',
    },
    before: `export default function BadCard({ hydrate }: { hydrate: string }) {
  const open = signal(false);
  return <button onClick={() => (open.value = !open.value)}>{hydrate}</button>;
}`,
    after: `export default function GoodCard({ initialMode = 'compact' }: { initialMode?: string }) {
  const open = signal(false);
  return <button onClick={() => (open.value = !open.value)}>{initialMode}</button>;
}
// app/routes/index.tsx
<GoodCard initialMode="compact" hydrate="idle" />`,
  },
  OEC9054: {
    cause: {
      en: 'A call-site `hydrate` value is not one of the supported strategies.',
      zh: '调用点 `hydrate` 的取值不在支持的水合策略内。',
    },
    fix: {
      en: 'Use `hydrate="load"` (default), `"idle"`, `"visible"` or `"only"`.',
      zh: '使用 `hydrate="load"`（默认）、`"idle"`、`"visible"` 或 `"only"`。',
    },
    before: `<Counter hydrate="media" />`,
    after: `<Counter hydrate="visible" />`,
  },
  OEC9055: {
    cause: {
      en: 'A prop crossing the server page/static parent → live island boundary is not statically serializable (function, `Map`/`Set`, class instance, symbol or cyclic value).',
      zh: '跨服务端页面/静态父组件 → live 交互岛边界的 prop 不是静态可序列化值（函数、`Map`/`Set`、类实例、symbol 或循环引用）。',
    },
    fix: {
      en: 'Pass serializable props from the page and let the island report back with `emit()` / a native `CustomEvent`, or compose a live child inside the live parent where callbacks may cross in memory.',
      zh: '页面只传可序列化 props，交互岛用 `emit()` / 原生 `CustomEvent` 回传；或把回调留在 live 父组件内部的 live 子组件之间，这些 prop 通过内存传递。',
    },
    before: `<Counter start={3} onChange={(n) => console.log(n)} />`,
    after: `<Counter start={3} />
// inside Counter: on click
emit('count-change', { count: count.value });`,
  },
  OEC9056: {
    cause: {
      en: 'Two in-app component modules derive the same deterministic tag name.',
      zh: '两个应用内组件模块推导出了同一个确定性标签名。',
    },
    fix: {
      en: 'Rename one component/module so the derived kebab-case tag is unique. Published component packages instead declare an explicit public `tag` with Layer-2 `defineElement`.',
      zh: '重命名其中一个组件或模块，让推导出的 kebab-case 标签唯一；可发布组件包则用 Layer-2 `defineElement` 显式声明公开 `tag`。',
    },
    before: `// app/components/counter.tsx + app/widgets/counter.tsx
// both derive the same tag`,
    after: `// app/components/counter.tsx -> Counter
// app/widgets/quote-counter.tsx -> QuoteCounter
// distinct deterministic tags`,
  },
  OEC9057: {
    cause: {
      en: 'An imported live component could not be resolved to module metadata, so the compiler cannot verify the JSX call site.',
      zh: '导入的 live 组件无法解析到模块元数据，编译器无法校验该 JSX 调用点。',
    },
    fix: {
      en: 'Import the component from a local source module or a declared component package with build metadata; avoid opaque runtime factories and unresolved aliases.',
      zh: '从本地源码模块或带构建元数据的已声明组件包导入组件，避免不透明运行时工厂和无法解析的别名。',
    },
    before: `// opaque re-export from an unresolved runtime factory
import Counter from 'some-dynamic-factory';

export default function Page() {
  return <Counter />;
}`,
    after: `import Counter from '../components/counter.tsx';

export default function Page() {
  return <Counter hydrate="visible" />;
}`,
    guides: ['/core/components/', '/guides/interop/'],
  },
  OEC9058: {
    cause: {
      en: 'A route still writes a hand-written lowercase tag for a local live component (for example `<my-counter>`).',
      zh: '路由仍为本地 live 组件手写小写标签（例如 `<my-counter>`）。',
    },
    fix: {
      en: 'Import the component and render it as JSX (`import MyCounter from "../components/my-counter"; <MyCounter />`). Run `oe migrate beta4` to rewrite tags automatically.',
      zh: '导入组件并用 JSX 渲染（`import MyCounter from "../components/my-counter"; <MyCounter />`）；运行 `oe migrate beta4` 可自动重写标签。',
    },
    before: `import '../components/my-counter';
export default function Page() {
  return <my-counter />;
}`,
    after: `import MyCounter from '../components/my-counter';
export default function Page() {
  return <MyCounter />;
}`,
  },
  OE_COMPONENT_PACKAGE_BUILD_TAG_REQUIRED: {
    cause: {
      en: 'A live component module published by a component package omits the explicit public `tag` in its Layer-2 `defineElement` declaration.',
      zh: '组件包发布的 live 组件模块没有在 Layer-2 `defineElement` 声明中写显式公开 `tag`。',
    },
    fix: {
      en: 'Add the stable public `tag` to `defineElement(Component, { tag: "acme-counter", ... })`; package tags are the external Web Component contract and must not be derived from file paths.',
      zh: '在 `defineElement(Component, { tag: "acme-counter", ... })` 中补上稳定的公开 `tag`；包标签是对外 Web Component 契约，不能从文件路径推导。',
    },
    before: `export default defineElement(Counter, {
  hydrate: 'visible',
});`,
    after: `export default defineElement(Counter, {
  tag: 'acme-counter',
  hydrate: 'visible',
});`,
  },
  'OE-ROUTE-001': {
    cause: {
      en: 'A page route module has no default export (or a near-miss spelling such as a named-only page function).',
      zh: '页面路由模块没有默认导出（或只导出了具名页面函数）。',
    },
    fix: {
      en: 'Default-export the page component: `export default function Page() { return <main />; }`.',
      zh: '默认导出页面组件：`export default function Page() { return <main />; }`。',
    },
    before: `export function Page() {
  return <main>Hello</main>;
}`,
    after: `export default function Page() {
  return <main>Hello</main>;
}`,
  },
  'OE-ROUTE-002': {
    cause: {
      en: 'A route module exports both `action` and `actions`.',
      zh: '路由模块同时导出了 `action` 与 `actions`。',
    },
    fix: {
      en: 'Keep exactly one: use `action` for a single handler, or `actions` with `default`/named handlers for several.',
      zh: '只保留一种：单个处理函数用 `action`，多个具名动作或默认动作放进 `actions`。',
    },
    before: `export function action() {}
export const actions = { save() {} };`,
    after: `export const actions = {
  default() {},
  save() {},
};`,
  },
  'OE-ROUTE-003': {
    cause: {
      en: 'A `.ts` API route module exports no uppercase HTTP method handler and no default export.',
      zh: '`.ts` API 路由模块没有导出大写 HTTP 方法处理函数，也没有默认导出。',
    },
    fix: {
      en: 'Export `GET`/`POST`/… methods, a `{ GET, POST }` default map, or a default function returning a `Response`.',
      zh: '导出 `GET`/`POST` 等方法、默认导出 `{ GET, POST }` 方法映射，或默认导出返回 `Response` 的函数。',
    },
    before: `// app/routes/api/ping.ts
export const helper = () => ({ pong: true });`,
    after: `// app/routes/api/ping.ts
export function GET() {
  return Response.json({ pong: true });
}`,
  },
  'OE-ROUTE-004': {
    cause: {
      en: 'A literal `<Form action="?/name">` targets a named action the route does not declare in `actions`.',
      zh: '字面量 `<Form action="?/name">` 指向了路由 `actions` 中未声明的具名动作。',
    },
    fix: {
      en: 'Declare the matching key in `actions`, or fix the form action selector.',
      zh: '在 `actions` 中声明对应键名，或修正表单的 action 选择器。',
    },
    before: `<Form method="post" action="?/save">…</Form>
// no actions.save`,
    after: `export const actions = {
  save: async ({ formData }) => redirect('/saved', 303),
};
// <Form method="post" action="?/save">…</Form>`,
  },
  'OE-ROUTE-005': {
    cause: {
      en: '`_error.tsx` is missing its default export or does not export an error-boundary function.',
      zh: '`_error.tsx` 缺少默认导出，或默认导出不是错误边界函数。',
    },
    fix: {
      en: 'Default-export a component receiving `ErrorBoundaryProps` (`{ status, error }`) and returning JSX.',
      zh: '默认导出接收 `ErrorBoundaryProps`（`{ status, error }`）并返回 JSX 的组件。',
    },
    before: `// app/routes/_error.tsx
export function RouteError() { return <main>Error</main>; }`,
    after: `// app/routes/_error.tsx
import type { ErrorBoundaryProps } from '@openelement/router';
export default function RouteError({ status }: ErrorBoundaryProps) {
  return <main><h1>Unavailable ({status})</h1></main>;
}`,
  },
  'OE-ROUTE-006': {
    cause: {
      en: 'A `.tsx` page and a `.ts` API module claim the same route path, so filesystem order would decide the winner.',
      zh: '`.tsx` 页面与 `.ts` API 模块声明了同一路由路径，构建不能依赖文件系统顺序决定谁生效。',
    },
    fix: {
      en: 'Rename one file so each URL has exactly one owner (for example move the API handler under `app/routes/api/`).',
      zh: '重命名其中一个文件，让每个 URL 只有一个归属（例如把 API 处理函数移到 `app/routes/api/` 下）。',
    },
    before: `app/routes/about.tsx
app/routes/about.ts`,
    after: `app/routes/about.tsx
app/routes/api/about.ts`,
  },
  'OE-ROUTE-007': {
    cause: {
      en: 'A parameterized route is static by default but does not export `staticPaths()`.',
      zh: '参数路由默认为静态路由，但没有导出 `staticPaths()`。',
    },
    fix: {
      en: 'Export `staticPaths()` returning the parameter objects, or export `const render = "dynamic"` to render per request.',
      zh: '导出返回参数对象数组的 `staticPaths()`，或导出 `const render = "dynamic"` 改为每次请求渲染。',
    },
    before: `// app/routes/posts/[id].tsx
export function loader({ params }: LoaderContext) {
  return { id: params.id };
}`,
    after: `// app/routes/posts/[id].tsx
export const render = 'dynamic';
export function loader({ params }: LoaderContext) {
  return { id: params.id };
}`,
  },
  'OE-ROUTE-008': {
    cause: {
      en: '`staticPaths()` returned duplicate parameter sets.',
      zh: '`staticPaths()` 返回了重复参数集。',
    },
    fix: {
      en: 'Return each parameter combination once.',
      zh: '确保每组参数只返回一次。',
    },
    before: `export function staticPaths() {
  return [{ id: 'one' }, { id: 'one' }];
}`,
    after: `export function staticPaths() {
  return [{ id: 'one' }, { id: 'two' }];
}`,
  },
  'OE-ROUTE-009': {
    cause: {
      en: 'A static page exports `middleware`. Static HTML is served as a file and never enters the request chain.',
      zh: '静态页面导出了 `middleware`。静态 HTML 作为文件直接提供，不经过请求链。',
    },
    fix: {
      en: 'Move cross-cutting logic to `app/middleware.ts`, or mark the route `render = "dynamic"` if it truly needs route-level middleware.',
      zh: '把横切逻辑移到 `app/middleware.ts`；若该路由确实需要路由级中间件，则改成 `render = "dynamic"`。',
    },
    before: `// app/routes/about.tsx (static)
export const middleware = [auth];
export default function About() { return <main />; }`,
    after: `// app/routes/about.tsx
export const render = 'dynamic';
export const middleware = [auth];
export default function About() { return <main />; }`,
  },
  'OE-ROUTE-010': {
    cause: {
      en: '`render` was re-exported instead of declared locally in the route module, so build analysis and runtime could disagree.',
      zh: '`render` 从其他模块 re-export，而非在路由模块本地声明，会导致构建分析与运行时可能不一致。',
    },
    fix: {
      en: 'Declare `export const render = "dynamic"` or `"static"` directly in the route file; `head` may still be re-exported.',
      zh: '在路由文件内直接声明 `export const render = "dynamic"` 或 `"static"`；`head` 仍可从其他模块 re-export。',
    },
    before: `export { render } from './mode';`,
    after: `export const render = 'dynamic';`,
  },
  'OE-MIGRATE-001': {
    cause: {
      en: 'A historical `_app`, `_middleware`, `_404` or `_500` file was found in the route tree.',
      zh: '路由树中存在历史的 `_app`、`_middleware`、`_404` 或 `_500` 文件。',
    },
    fix: {
      en: 'Rename/move to the current conventions: `app/layout.tsx`, `app/middleware.ts`, `app/routes/404.tsx` and `app/routes/_error.tsx`.',
      zh: '按当前约定迁移：`app/layout.tsx`、`app/middleware.ts`、`app/routes/404.tsx` 与 `app/routes/_error.tsx`。',
    },
    before: `app/routes/_middleware.ts
app/routes/_404.tsx`,
    after: `app/middleware.ts
app/routes/404.tsx`,
  },
  'OE-MIGRATE-002': {
    cause: {
      en: 'Components still live in the historical `app/islands/` directory.',
      zh: '组件仍位于历史的 `app/islands/` 目录。',
    },
    fix: {
      en: 'Move components to `app/components/` (and update `dirs.islands` if it pointed at `app/islands`).',
      zh: '把组件移到 `app/components/`（若 `dirs.islands` 曾指向 `app/islands` 也一并更新）。',
    },
    before: `app/islands/my-counter.tsx`,
    after: `app/components/my-counter.tsx`,
  },
  OE_MIGRATE_SIDECAR_INVALID: {
    cause: {
      en: 'The Beta 4 codemod met an `openElement` sidecar that is not a readable static literal object, so it cannot rewrite it safely.',
      zh: 'Beta 4 代码重写遇到无法解析为静态字面量对象的 `openElement` sidecar，无法安全改写。',
    },
    fix: {
      en: 'Replace dynamic sidecar expressions with a plain literal, or migrate the component manually to ESM CSS imports, `<template shadowrootmode>` and call-site `hydrate`.',
      zh: '把动态 sidecar 表达式改为普通字面量，或手动把组件迁移为 ESM CSS 导入、`<template shadowrootmode>` 与调用点 `hydrate`。',
    },
    before: `const mode = readRootMode();
export const openElement = { root: mode, styles: ['./counter.css'] };`,
    after: `// app/components/counter.tsx
import './counter.css';
export default function Counter() {
  return <template shadowrootmode="open"><slot /></template>;
}`,
  },
  OE_MIGRATE_HYDRATE_UNSUPPORTED: {
    cause: {
      en: 'A Beta 3 sidecar used a hydration strategy (`media` or `none`) that has no direct Beta 4 call-site spelling.',
      zh: 'Beta 3 sidecar 使用了 Beta 4 调用点没有直接写法的水合策略（`media` 或 `none`）。',
    },
    fix: {
      en: 'Replace `media` with a call-site strategy such as `hydrate="visible"` or `hydrate="idle"` and encode the media condition in component logic, or keep the server-rendered markup only (`none`) without shipping a client chunk.',
      zh: '把 `media` 改为 `hydrate="visible"` 或 `hydrate="idle"` 并在组件逻辑中处理媒体条件；`none` 则只保留服务端标记、不发送客户端分块。',
    },
    before: `export const openElement = {
  hydrate: 'media',
  media: '(min-width: 600px)',
};`,
    after: `// app/routes/index.tsx
<Chart hydrate="visible" />
// handle the width condition inside Chart with matchMedia in effect().`,
  },
  OE_CSRF_INVALID_ALLOWED_ORIGIN: {
    cause: {
      en: 'An entry in `csrf.allowedOrigins` or the request env `OPEN_ELEMENT_CSRF_ALLOWED_ORIGINS` is not a canonical http(s) origin.',
      zh: '`csrf.allowedOrigins` 或请求环境 `OPEN_ELEMENT_CSRF_ALLOWED_ORIGINS` 中的条目不是规范的 http(s) 来源。',
    },
    fix: {
      en: 'Write bare `scheme://host[:port]` origins only; remove paths, queries, fragments, credentials, `*` and `null`. The policy fails closed the first time CSRF is evaluated.',
      zh: '只写裸 `scheme://host[:port]` 来源；去掉路径、查询、片段、凭据、`*` 与 `null`。策略在首次执行 CSRF 检查时会 fail closed。',
    },
    before: `openElement({
  csrf: { allowedOrigins: ['https://partner.example/path'] },
});`,
    after: `openElement({
  csrf: { allowedOrigins: ['https://partner.example'] },
});`,
  },
  OE_FORM_UNCOMPILED: {
    cause: {
      en: '`Form` was called directly at runtime instead of being compiled by the openElement Vite plugin.',
      zh: '`Form` 在运行时被直接调用，没有经过 openElement Vite 插件编译。',
    },
    fix: {
      en: 'Render `<Form>` as JSX in a route module processed by the build plugin; a native `<form>` needs no compilation.',
      zh: '在经构建插件处理的路由模块里以 JSX 渲染 `<Form>`；原生 `<form>` 不需要编译。',
    },
    before: `const html = Form({ method: 'post', children: '…' });`,
    after: `export default function Page() {
  return <Form method="post">…</Form>;
}`,
  },
  OE_SSG_CSP_META_UNSUPPORTED: {
    cause: {
      en: 'A static build asked for `<meta http-equiv="Content-Security-Policy">` delivery with directives a meta tag cannot enforce (`frame-ancestors`, `report-uri`, `report-to`, `sandbox`) or with `reportOnly: true`.',
      zh: '静态构建要求通过 `<meta http-equiv="Content-Security-Policy">` 交付 CSP，但包含 meta 无法执行的指令（`frame-ancestors`、`report-uri`、`report-to`、`sandbox`）或启用了 `reportOnly: true`。',
    },
    fix: {
      en: 'For a pure static site, set full CSP response headers (including `frame-ancestors`) in host `_headers`/nginx rules; keep `meta` delivery to the directives it supports.',
      zh: '纯静态站点应在宿主 `_headers`/nginx 规则里配置完整 CSP 响应头（含 `frame-ancestors`）；`meta` 交付只保留它支持的指令。',
    },
    before: `openElement({
  middleware: { csp: { policy: "default-src 'self'; frame-ancestors 'none'" } },
});`,
    after: `# public/_headers
/*
  Content-Security-Policy: default-src 'self'; frame-ancestors 'none'`,
  },
  OE_UNTRUSTED_HTML_SINK: {
    cause: {
      en: 'An `innerHTML` sink carrying `trustedHtml` received a plain string or a forged `{ html: "…" }` object instead of a `trustedHtml()` value.',
      zh: '带 `trustedHtml` 标记的 `innerHTML` 接收点收到了普通字符串或伪造的 `{ html: "…" }` 对象，而不是 `trustedHtml()` 包装值。',
    },
    fix: {
      en: 'Pass only values created by `trustedHtml()` after reviewing or sanitizing the HTML; keep the brand through direct props (it does not survive JSON).',
      zh: '先审核或消毒 HTML，再传入 `trustedHtml()` 的返回值；品牌标记需通过 props 直接传递（不会随 JSON 保留）。',
    },
    before: `<section innerHTML={rawHtml} trustedHtml />`,
    after: `const html = trustedHtml(reviewedHtml);
<section innerHTML={html} trustedHtml />`,
  },
  OE_UNSAFE_URL_SINK: {
    cause: {
      en: 'A dynamic URL reached an `href`/`src`/`action` sink with an unsafe scheme such as `javascript:` or `data:`.',
      zh: '动态 URL 带着 `javascript:`、`data:` 等危险协议进入了 `href`/`src`/`action` 接收点。',
    },
    fix: {
      en: 'Validate user-supplied URLs against an allowlist and fall back to a safe path; let `redirect()` enforce its own root-relative/http(s) shape for redirects.',
      zh: '用白名单校验用户提供的 URL 并回退到安全路径；重定向交给 `redirect()` 校验其根相对/http(s) 形状。',
    },
    before: `<a href={params.next}>Continue</a>`,
    after: `const next = safePath(params.next, '/');
<a href={next}>Continue</a>`,
  },
  OEIR_DEFINED_ELEMENT_STYLES_UNSUPPORTED: {
    cause: {
      en: '`defineElement(Component, options)` received a `styles` field. `styles` is not part of the Layer-2 option contract.',
      zh: '`defineElement(Component, options)` 传入了 `styles` 字段；`styles` 不属于 Layer-2 选项契约。',
    },
    fix: {
      en: 'Import the stylesheet as a side effect in the component module and let the compiler adopt it into the element root.',
      zh: '在组件模块中副作用导入样式表，让编译器把它 adopt 到元素根。',
    },
    before: `export default defineElement(Counter, {
  tag: 'acme-counter',
  styles: ['./counter.css'],
});`,
    after: `import './counter.css';
export default defineElement(Counter, { tag: 'acme-counter' });`,
  },
  OE_RUNTIME_STATIC_RANGE_MISMATCH: {
    cause: {
      en: 'The server-rendered static DOM range no longer matches the compiled template (markup edited before upgrade, extra/missing nodes or wrong host ancestry).',
      zh: '服务端渲染的静态 DOM 范围与编译模板不再匹配（升级前篡改了标记、节点增减或宿主祖先错误）。',
    },
    fix: {
      en: 'Do not mutate server-rendered island markup before upgrade; keep SSR output and compiled templates in sync. Claim recovery only handles recoverable mid-tree mismatches and fails closed otherwise.',
      zh: '升级前不要改写服务端交互岛标记，保持 SSR 输出与编译模板一致；claim 恢复只处理可恢复的树中错位，其他情况 fail closed。',
    },
    before: `<oe-counter><span>0</span></oe-counter>
<script>document.querySelector('oe-counter span').remove();</script>`,
    after: `<oe-counter><span>0</span></oe-counter>
<!-- let native Custom Element upgrade and claim handle the DOM -->`,
  },
  OE_SCAN_ROUTES_DIR_MISSING: {
    cause: {
      en: 'The project has no routes directory, and no `routesDir` override was configured.',
      zh: '项目缺少 routes 目录，也没有配置 `routesDir` 覆盖路径。',
    },
    fix: {
      en: 'Create `app/routes/index.tsx` or set `routesDir` in `openElement({ ... })`.',
      zh: '创建 `app/routes/index.tsx`，或在 `openElement({ ... })` 中配置 `routesDir`。',
    },
    before: `// empty project
// no app/routes directory`,
    after: `// app/routes/index.tsx
export default function HomePage() {
  return <main><h1>Hello</h1></main>;
}`,
  },
  OE_DOCTOR_VERSION_MISMATCH: {
    cause: {
      en: 'Installed `@openelement/element` and `@openelement/router` versions do not match.',
      zh: '已安装的 `@openelement/element` 与 `@openelement/router` 版本不一致。',
    },
    fix: {
      en: 'Install matching versions together, then rerun `oe doctor --strict`.',
      zh: '一起安装匹配的版本，然后重新运行 `oe doctor --strict`。',
    },
    before: `@openelement/element: 1.0.0-beta.2
@openelement/router: 1.0.0-beta.3`,
    after: `npm install @openelement/element@latest @openelement/router@latest
npx oe doctor --strict`,
  },
  OE_DOCUMENT_HEAD_INVALID: {
    cause: {
      en: 'A page `head` field or structured-data value violates the Document contract (invalid `lang`, wrong field shape, non-plain JSON-LD, disallowed `http-equiv`, etc.).',
      zh: '页面 `head` 字段或结构化数据违反 Document 契约（非法 `lang`、字段形状错误、非纯 JSON-LD、被禁止的 `http-equiv` 等）。',
    },
    fix: {
      en: 'Use the structured `PageHead` fields (`lang`, `title`, `description`, `meta`, `canonical`, `alternates`, `structuredData`) and plain JSON for JSON-LD; avoid object spreads with unknown keys.',
      zh: '使用结构化 `PageHead` 字段（`lang`、`title`、`description`、`meta`、`canonical`、`alternates`、`structuredData`），JSON-LD 只放纯 JSON；避免未知键的对象展开。',
    },
    before: `export const head = {
  title: 'About',
  structuredData: [{ date: new Date() }],
};`,
    after: `export const head = {
  title: 'About',
  structuredData: [{ '@context': 'https://schema.org', '@type': 'WebPage', name: 'About' }],
};`,
  },
  OE_RUNTIME_CLAIM_RECOVERED: {
    cause: {
      en: 'An initial claim mismatch was locally repairable, so the lazy runtime recovery chunk repaired the subtree and hydration continued.',
      zh: '初始 claim 错位可局部修复，懒加载的运行时恢复分块修复了子树，水合继续进行。',
    },
    fix: {
      en: 'No action is required when the page is healthy, but check for extensions or scripts mutating island HTML before upgrade; larger mismatches fail closed with `OE_RUNTIME_CLAIM_RECOVERY_FAILED`.',
      zh: '页面正常时无需处理，但应排查扩展或脚本是否在升级前改写了交互岛 HTML；更大范围的错位会以 `OE_RUNTIME_CLAIM_RECOVERY_FAILED` fail closed。',
    },
  },
  OE_RUNTIME_CLAIM_RECOVERY_FAILED: {
    cause: {
      en: 'The initial claim mismatch could not be repaired by the recovery chunk, so the original claim error was rethrown fail-closed.',
      zh: '初始 claim 错位无法由恢复分块修复，因此按 fail closed 重新抛出原始 claim 错误。',
    },
    fix: {
      en: 'Do not rewrite server-rendered island DOM before upgrade, and ensure the deployed HTML and island JS chunk come from the same build.',
      zh: '不要在升级前改写服务端渲染的交互岛 DOM，并确保部署的 HTML 与交互岛 JS 分块来自同一次构建。',
    },
  },
  OE_MIGRATE_HYDRATE_CALLSITE: {
    cause: {
      en: 'The codemod could not find a call site for a migrated component to attach the non-default `hydrate` strategy.',
      zh: '代码重写找不到已迁移组件的调用点，无法为其附上非默认 `hydrate` 策略。',
    },
    fix: {
      en: 'Read the emitted `// TODO(openelement beta4): ...` comment and add the matching `hydrate="..."` attribute at each JSX call site.',
      zh: '查看生成的 `// TODO(openelement beta4): ...` 注释，并在每个 JSX 调用点补上对应的 `hydrate="..."` 属性。',
    },
  },
};

export function errorDetail(code: string): ErrorDetail | undefined {
  return ERROR_DETAILS[code];
}
