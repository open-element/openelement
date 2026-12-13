---
status: active
topic: Shim inventory
summary: Active platform adapters and temporary shims with their owners, source locations, removal conditions and dispositions.
---

# 平台适配与临时实现（P5）

按[设计原则](./design-principles.md)逐个发布周期复查。新增适配时在同一变更登记，达到退役条件即删除实现和对应行。保留编号供[接缝表](./seams.md)引用。标准 JSX 入口、宿主扩展点、测试替身和检查工具本身不构成平台适配。

处置限于“现在删”“条件到即删”“保留为平台边缘”。位置列列出仓库相对路径，可附行号或行范围。运行 `vp run --no-cache --fail-if-no-match --filter @openelement/tools-repo shims:check` 核验。

| # | 职责与原因 | 位置 | 所有者 | 退役条件 | 处置 |
| --- | --- | --- | --- | --- | --- |
| 4 | SSR 引用已发射的样式 URL。项目内样式缺失时报错，仅根目录外且未进入客户端图的包样式告警后内联。 | `packages/router/src/vite/internal/style-assets.ts`、`packages/router/src/vite/internal/style-assets-server-build.ts` | Router 样式构建 | 服务端独用的外部包样式都可发射为资源并通过链接交付时删除文本分支。 | 保留为平台边缘 |
| 5 | `ShimStyleSheet` 为无 CSSOM 的服务端提供 `replaceSync` 和可读规则。 | `packages/element/src/internal/core/style-sheet.ts:12`、`packages/element/src/internal/core/style-sheet.ts:97` | Element core | 所有受支持服务端都可构造 `CSSStyleSheet`、替换并读取规则。 | 保留为平台边缘 |
| 6 | 模块求值前提供 `customElements` 注册表与 `CSSStyleSheet`，注册表标记支持开发重求值。 | `packages/router/src/vite/internal/ssg/ssr-polyfills.ts`、`packages/router/src/cli/build-ssg.ts` | Router SSR | 目标环境原生提供对应能力，或模块不再依赖相应全局时逐项移除。 | 保留为平台边缘 |
| 7 | 解析后实例化 DSD，重插 WebKit 迁入未升级宿主阴影树的嵌套元素，并逐根监听提交事件。 | `packages/router/src/vite/internal/ssg/morph-webkit-fix.ts`、`packages/router/src/vite/internal/ssg/form-enhance.ts`、`packages/router/__tests__/morph-webkit-upgrade-pin.browser.test.ts` | Router morph 与表单增强 | 逐项移除。所有目标引擎的 DOMParser 实例化 DSD 后删 #579。WebKit 在迁入时原生升级且禁用重插后三条回归路径 s5、s7、s8 仍通过时删 #604。所有引擎的 submit 跨阴影边界传播后删 #610。见 [ADR-0188](../adr/ADR-0188-navigation-api-browser-floor.md)。 | 保留为平台边缘 |
| 9 | 把 Nitro 事件转换为标准请求上下文，隔离宿主差异。 | `packages/router/src/nitro-mount.ts` | Router 部署入口 | 停止支持 Nitro 或其原生入口可直接消费标准处理器。 | 保留为平台边缘 |
| 10 | `serveFetch` 将 node:http 消息转换为 Fetch 请求和响应。 | `packages/router/src/internal/node-http.ts` | Router 本地服务 | Node 原生提供 Fetch 处理器服务器或移除本地 Node 服务目标。 | 保留为平台边缘 |
| 11 | Workers 通过 `nodeCompat` 提供服务端依赖的 Node 内建模块。边界检查限制为 `node:process` 和 `node:buffer`。 | `apps/saas/nitro.config.ts:25`、`tests/fixtures/router-nitro/nitro.config.ts:33`、`tools/repo/check-workers-boundary.ts` | SaaS 与 Nitro 部署配置 | Workers 产物不再使用这两个内建模块时关闭该选项并移除 unenv。 | 保留为平台边缘 |
| 13 | `ParserPort` 为严格编译提供 TypeScript AST、父节点、源码位置和诊断。 | `packages/compiler/src/internal/compiler/semantic-core/parse-module.ts` | Compiler 语义核 | 替代解析器覆盖严格编译、发现和类型宿主，并验证节点语义、绑定、位置与诊断等价。 | 保留为平台边缘 |
| 14 | `@preact/signals-core` 提供响应式原语。 | `packages/element/src/internal/signal/` | Element signals | 平台 Signals 可用或替换内建引擎时移除 Preact 适配。 | 保留为平台边缘 |
| 15 | `URLPatternRouter` 归一化路径，`URLPatternList` 按注册顺序匹配多个模式。单模式使用原生或注入的构造器。见 [ADR-0154](../adr/ADR-0154-alpha-baseline-removals.md) 和 [ADR-0152](../adr/ADR-0152-product-router-and-alpha-convergence.md)。 | `packages/router/src/internal/router/url-pattern-router.ts`、`packages/router/package.json`、`tests/fixtures/url-pattern-list-audit/` | Router 路由核 | 平台或路由核提供等价批量匹配并验证顺序、优先级、参数和路由身份。 | 保留为平台边缘 |
| 16 | 依据 [ADR-0157](../adr/ADR-0157-web-component-admission-tiers.md) 将第三方 CEM 映射到 T0–T3 准入层级。 | `packages/router/src/vite/internal/ssg/cem-compat.ts`、`packages/router/src/vite/internal/ssg/cem-scanner.ts` | Router SSG | CEM 规范变更时替换对应分类逻辑，终止互操作承诺时移除。 | 保留为平台边缘 |
| 21 | 按标签原子配对构造器与宿主渲染器，供请求期嵌套序列化使用，避免探测模块形状。 | `packages/router/src/vite/internal/server-runtime/security.ts:160-197`、`packages/router/src/vite/internal/server-runtime/app.ts:321`、`packages/router/src/vite/internal/ssg/entry-ssr-registration.ts`、`packages/router/src/vite/internal/ssg/entry-orchestrator.ts`、`packages/protocol/src/registry-markers.ts:54`、`packages/element/src/internal/compiled/server/generated-host-renderer.ts:11`、`packages/element/src/internal/compiled/server/generated-host-renderer.ts:81`、`tools/repo/check-browser-entry-graph.ts` | Router 的 `installSsrRegistryGuard` | 请求渲染器从编译产物或静态导入取得宿主且不再读取 `SSR_REGISTRY_GENERATED_HOSTS` 时同步删除配对、装配、发射、读者和标记。更新 `interface:snapshot:write`，同一干净提交的适用生产图须全部 MET，`gate:source` 和 `gate:packed` 通过。 | 条件到即删 |
| 22 | mount 和 claim 按轮次保留子实例，结构变化或销毁时释放，重连时避免重复 setup。 | `packages/element/src/internal/compiled/runtime/instance-ledger.ts`、`packages/element/src/internal/compiled/runtime/instance-ledger-core.ts`、`packages/element/src/internal/compiled/runtime/instance-ledger-retention.ts`、`packages/element/src/internal/compiled/runtime/instance-ledger-passes.ts`、`packages/element/src/internal/compiled/generated-element/shell-state.ts`、`packages/compiler/src/internal/compiler/semantic-ir/generated-leaf/instance-retention.ts`、`packages/compiler/src/internal/compiler/semantic-ir/generated-leaf/runtime-imports.ts`、`packages/element/src/internal/compiled/leaf-runtime.ts` | Element 生成运行时与 Compiler 保留计划 | 预编译分发取代发射式保留计划，编译产物不再导入账本且 `gate:source` 通过。 | 条件到即删 |
| 23 | `test:p1` 检查 Site 与 SaaS 的浏览器入口图。可达块含 Hono 判 VIOLATED，完整且合规判 MET，缺失、损坏或版本不符判 UNPROVEN。仅解析未交付的模块只报告。 | `packages/router/src/vite/internal/browser-entry-graph.ts`、`packages/router/src/vite/internal/browser-entry-graph-artifact.ts`、`tools/repo/check-browser-entry-graph.ts` | Router 客户端构建 | 替代检查在两份真实构建重放三种判定后删除重复 CLI，图工件不发布。 | 条件到即删 |
| 24 | 服务端阴影岛没有可证实的 DSD 生产者时以 `OE_ISLAND_STYLE_SHADOW_UNWIRED` 拒绝样式。纯客户端实例不需要服务端生产者。 | `packages/router/src/vite/internal/ssg/island-style-admission.ts`、`packages/router/src/vite/internal/ssg/package-component-styles.ts`、`packages/router/src/vite/internal/ssg/island-scanner.ts`、`packages/router/__tests__/island-styles.test.ts`、`packages/element/__tests__/compiled-server/generated-light-styles.test.ts`、`packages/compiler/__tests__/semantic-ir/generated-element.client-styles.test.ts`、`packages/element/__wtr__/tests/client-only-styles.test.js` | Router SSG 样式准入 | 普通和预编译包岛都能生成宿主，且跨模块扫描能证明组合具有生产者后才可移除三处拒绝。删除公开错误码另需所有者批准。 | 条件到即删 |
