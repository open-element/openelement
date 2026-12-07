---
status: active
topic: Shim inventory
summary: Every compatibility layer with owner, direction, reason, retirement condition and disposition; machine-read by shims:check.
---

# Shim 盘点（P5 登记簿）

设计宪法 P5 要求：每个 shim 落地时写明退役条件；"平台追账评审"每个
release 周期用这把尺子重温一遍。本文件是那个此前缺失的登记簿
（issue #1559）：全仓每一个兼容层 / 适配器 / 垫片，逐项标注所有者、
方向、存在原因、退役条件与处置。

处置只有三档：**现在删** / **条件到即删**（条件写死，条件到即执行删除，
不等下一次评审）/ **保留为平台边缘**（平台尚未追上，删除条件是平台事件
而非工程事件），外加 **已删**（退役已执行的历史记录）。默认倾向删：登记
一项却不写条件 = 缺陷。这条封闭词表由
`tools/repo/check-shims.ts`（`@openelement/tools-repo#shims:check`，跑在
`gate:source` 里）机器校验。

（本页只保留登记表与逐条详情；英文契约摘要、审计排除项、注销史与复审机制见
[登记簿维护页](./shim-registry-maintenance.md)。）

## 汇总表

| # | 垫片 / 适配层 | 位置 | 处置 |
| --- | --- | --- | --- |
| 1 | 岛 CSS 压缩变换（#1543） | ~~packages/router/src/vite/internal/island-css.ts~~ | **已删（#1558）** |
| 2 | `styleAssetProtocol` 激活开关（#1553） | ~~element 编译器选项~~ | **已删（#1558）** |
| 4 | dev/SSR 内联 sheet 适配器（#1553） | `packages/router/src/vite/internal/style-assets.ts` | 保留为平台边缘（dev 半边已移除；SSR 文本待 server-only CSS 资产发现） |
| 5 | `ShimStyleSheet`（SSR 侧 CSSStyleSheet） | `packages/element/src/internal/core/style-sheet.ts` | 保留为平台边缘 |
| 6 | SSR 全局垫片（CSSStyleSheet banner + customElements stub） | `packages/router/src/vite/internal/ssg/ssr-polyfills.ts` | 保留为平台边缘 |
| 7 | 浏览器怪癖台账（#579/#604/#610） | `packages/router/src/vite/internal/ssg/morph-webkit-fix.ts`、`packages/router/src/vite/internal/ssg/form-enhance.ts` | 保留为平台边缘（各条目自带删除条件；#604 于 2026-12-01 复测仍未满足，见 §7） |
| 8 | `@lit-labs/ssr` 全局 DOM shim | ~~packages/router/src/lit-ssr.ts~~ | **已删（ADR-0152 2026-11-08 零兼容退役）** |
| 9 | Nitro mount 适配 | `packages/router/src/nitro-mount.ts` | 保留为平台边缘（P5 明示的部署边界） |
| 10 | node:http `serveFetch` 适配 | `packages/router/src/internal/node-http.ts` | 保留为平台边缘 |
| 11 | Workers `nodeCompat`（unenv） | `apps/saas/nitro.config.ts`、fixture 同形 | 保留为平台边缘 |
| 12 | `Deno.Command` 形状仿真（deno→node 残余） | `tools/repo/node-command.ts`（形状仿真已删，模块保留为一等 spawn 助手） | **已删（N-1：重塑为一等 spawn 助手，2026-10-13）** |
| 13 | TypeScript `ParserPort` 后端 | `packages/compiler/src/internal/compiler/semantic-core/parse-module.ts` | 保留为平台边缘（双触发器已写死） |
| 14 | signal 引擎 Preact 适配 | `packages/element/src/internal/signal/` | 保留为平台边缘 |
| 15 | `@openelement/url-pattern-list` 维护 fork | `packages/router/src/internal/router/url-pattern-router.ts` | 保留为平台边缘（附评估结论） |
| 16 | CEM 兼容分类（第三方 WC 准入） | `packages/router/src/vite/internal/ssg/cem-compat.ts` | 保留为平台边缘（产品互操作面） |
| 17 | 渲染器适配缝（native / lit；lit 分支已删） | ~~packages/router/src/lit.ts~~、~~packages/router/src/lit-ssr.ts~~（native 选择缝保留于 `packages/router/src/vite/internal/ssg/renderer-adapter.ts`） | **已删（ADR-0152 2026-11-08 零兼容退役；native 为唯一渲染器）** |
| 18 | legacy 虚拟入口 id（`virtual:open-hono-entry`，ADR-0152） | `packages/router/src/vite/plugin-virtual-modules.ts` | 条件到即删（磁盘文件名前缀清理已移除。构建通过 Rolldown 入口及依赖元数据识别当前空触发器，验证见 `packages/router/__tests__/build-trigger-artifact.test.ts`。开发 SSR 仍通过原虚拟 ID 加载入口，待入口协议迁移后再移除） |
| 19 | ~~Part Program 执行器（旧执行后端）~~ **已删除（Alpha16，2026-11-25）** | ~~packages/element/src/internal/compiled/facade-host.ts~~（原执行器入口；~~packages/element/src/internal/compiled/runtime/error-boundary.ts~~、~~packages/element/src/internal/compiled/stream-state.ts~~ 与 class lane 同一变更集删除） | **已删（Alpha16，2026-11-25，`8d5058891`）**（class lane 删除时执行器作为同一变更集移除。生成 lane 的 shell 通过 `generated-element/shell.ts` 自行 mount/claim，`leaf-runtime.ts` 是叶子端的闭合集合，从不导入这些端点——已实测 `element-runtime` chunk 不再包含执行器。孤儿模块由 `vp-pack` 的“has no packed .js”门禁抓出并一并删除，那正是该门禁存在的理由。） |
| 20 | ~~Class authoring API（旧作者面）~~ | ~~packages/element/src/open-element-implementation.ts~~（`OpenElement` 基类及 class-lane 配置已删除；~~base.ts~~ entry 子路径后于 Alpha17 随 `./base` 退役，见 ADR-0184） | **已删（Alpha16，2026-11-25，`8d5058891`）**（ADR-0173 第四轮批准零兼容退役；class lane 随 Alpha16 删除，公开面只保留 Native Custom Element 边界，不留适配器。C-1/C-3 能力清单证据与 starter/文档迁移此前已落地。） |
| 21 | 生成宿主注册对（M11 垂直切片，ADR-0181） | `packages/router/src/vite/internal/server-runtime/security.ts`（`registerIsland`）+ `packages/protocol/src/registry-markers.ts`（`SSR_REGISTRY_GENERATED_HOSTS`） | 条件到即删（出现一条不读 `SSR_REGISTRY_GENERATED_HOSTS` 的请求期 renderer 路径后，在同一变更集删除配对表与标记） |
| 22 | 私有实例保留账本（ADR-0181） | `packages/element/src/internal/compiled/runtime/instance-ledger.ts`（模块门面）；`packages/element/src/internal/compiled/runtime/instance-ledger-core.ts`、`packages/element/src/internal/compiled/runtime/instance-ledger-retention.ts`、`packages/element/src/internal/compiled/runtime/instance-ledger-passes.ts`（拆分实现）；`packages/element/src/internal/compiled/generated-element/shell-state.ts`（直接运行时消费者）；`packages/compiler/src/internal/compiler/semantic-ir/generated-leaf/instance-retention.ts`（保留计划所有者，legacy 降级在此判定）；`packages/compiler/src/internal/compiler/semantic-ir/generated-leaf/runtime-imports.ts`（账本 import 的发射者） | 条件到即删（预编译分发取代发射式保留计划、且无编译器发射模块再 import 该账本） |
| 23 | browser-entry-graph 观测工件与检查器（temporary-by-intent） | `packages/router/src/vite/internal/browser-entry-graph.ts`、`packages/router/src/vite/internal/browser-entry-graph-artifact.ts`、`tools/repo/check-browser-entry-graph.ts` | 条件到即删（P1 判 MET 且该证据并入 release 门禁后移除一次性检查器；工件本身不进入发布面） |
| 24 | server-rendered shadow island 缺少 producer 时的 `OE_ISLAND_STYLE_SHADOW_UNWIRED` 拒绝（ADR-0181） | `packages/router/src/vite/internal/ssg/island-style-admission.ts`（`missing-producer` 与 `lane-refused` 两处抛点）、`packages/router/src/vite/internal/ssg/package-component-styles.ts`（预编译组件包抛点） | 条件到即删（三处拒绝均失去存在理由：情形一、三需 server-rendered 生成岛全部获得 producer，情形二需扫描能为跨模块组合证明 producer） |
| 26  | rolldown-vite `buildStart` 诊断先行垫片（#1616）                                                   | `packages/router/src/vite/internal/build-diagnostics.ts`（`reportScanFatal` 已删除）                                                                                                                                                                                                                                                                                                                                            | **已删（Alpha19）**                                                                                                                                                                                                                                                                                                                                             |
| 27 | #1558 前已发布产物的样式边兼容读 | ~~packages/router/src/vite/internal/compiled-artifact-style-requests.ts~~ | **已删（Alpha17）** |
| 28 | `registerOpenUi` published-API 空操作垫片（`@openelement/ui`） | ~~packages/ui/src/register.ts~~ | **已删（Alpha16 线；该 shim 写的 breaking-alpha 条件已满足）** |
| 29 | 客户端路由导航驱动回退（History API → Navigation API，A18-03 P1） | ~~packages/router/src/navigation/pushstate-fallback.ts~~（回退 driver；seam 现由 `packages/router/src/navigation/navigation-api.ts` 单一 driver 拥有） | **已删（A18-03 P1，2026-11-30，ADR-0188）** |
| 30 | `acceptPendingIslandEvent` 的 legacy 无声明标签分支（升级前交互捕获） | `packages/element/src/internal/compiled/runtime/pre-upgrade-event-path.ts` | 条件到即删（`startDocumentIslands` 总是传入非空声明集、或在零 island 页面不再安装捕获后，删除 dash 启发式回退与 legacy `catch`） |
| 31 | legacy head 通道与 opt-in `criticalAssets` 通道并存 | `packages/router/src/vite/plugin-config.ts`（`computeHeadExtras` 汇合点）；`packages/router/src/vite/head-injection.ts`（`buildHeadExtras`）；`packages/router/src/vite/internal/ssg/critical-assets.ts`（`buildCriticalHeadExtras`）；`packages/router/src/internal/head-safety.ts`（同源的两层扫描器） | 条件到即删（`criticalAssets` 成为唯一 head 通道或 `buildHeadExtras` 改写为其预设，且 `apps/` 与 `examples/` 全部迁离 `headExtras`/`inject`） |

没有"现在删"项：扫描发现的文本级残余（脚本头部陈旧的 `deno run` 用法
散文）已在 alpha8/alpha10 清理；其余命中要么已含书面退役条件，要么是
平台缺口本身。（2026-10-13 追加：第 12 项的退役条件随后到期并由 N-1 重塑
执行——形状仿真已删，模块改为一等 spawn 助手，见条目详情；其余结论不变。）

## 条目详情

### 1. 岛 CSS 压缩变换（#1543）——已删（#1558，2026-10-07）

- 所有者（历史）：router OE Vite plugin（`packages/router/src/vite/internal/island-css.ts`，
  已随本项删除）。
- 退役条件已满足：#1558 把唯一创作形态改为 `.css` 文件 + import（css
  字符串模板整体退役，P5 无 shim），island chunk 里不再有任何 JS 内嵌
  CSS 可压。`island-css.ts` 与 `open:minify-island-css` transform、
  `island-css.test.ts` / `island-css-pipeline.test.ts` 守卫一并删除；
  接缝登记表的 "Island CSS shipped bytes (#1543)" 行随之注销。

### 2. `styleAssetProtocol` 激活开关（#1553）——已删（#1558，2026-10-07）

- 所有者（历史）：element 编译器选项 / router 样式准入（`style-admission.ts`
  + OEC9028，已随本项删除）。
- 退役条件已满足（ADR-0164 2026-10-07 修正案所记录的条件）：#1558 删除
  字符串准入机器（`style-admission.ts` + OEC9028）时一并退役了该选项，
  样式请求通道改为对编译模块的已授权 `.css` import 边的无条件登记
  （`style-requests.ts` 边注册表，P8 单写者不变）。

### 4. dev/SSR 内联 sheet 适配器——dev 半边已删除（S-C1.3），SSR 文本形态保留为边界

- 所有者（历史）：router（`inlineSheetAdapterModule`（已删除）/
  `serverStyleAssetPlugin`（保留），同在原 `style-assets.ts`）。
- 方向：dev server / SSR build → 模块图内联的 sheet 文本。
- 退役条件之一已经兑现（alpha15 S-C1.3，"dev 学会用 HTTP 服务协议资产"）：
  dev 通道现在把每条 authored 边服务为真实的 `text/css` 资源
  （`<base>.openElement/authored-css.<digest>.css`，字节 = Vite 自身
  `?inline` 处理后再做 S-C1.2 作用域投影），客户端适配器只携带 URL 并
  `fetch()` + `replace()` 到按 realm/边持有的共享 `CSSStyleSheet`
  （`STYLE_SHEET_LIVE` 使其在 markup 已声明同一链接时仍被 adopt，HMR 才能
  就地更新已连接的根）。`inlineSheetAdapterModule` 与其
  `replaceSync(<内联 CSS>)` 生成物、以及 `.css` 编辑触发的 full-reload
  分支都随之删除。
- 仍保留的一侧：SSR 构建对"没有产出资产的 sheet"（客户端图看不见的组件，
  如非 island 的页面组件；应用自带的内存 sheet）继续内联其文本
  —— 这是 S-C1.2 记录的边界，不是 dev 通道的退路，且文本本身就是构建期
  `@scope` 投影。dev 下这类 sheet 不再内联（dev 端点覆盖每条 edge）。
- 同源修正（S-C1.3 follow-up）：BUILD 侧发出的 `.css` 资产也不再是
  "作者原字节"而是同一条 Vite `?inline` 处理链的产物（`@import` 展开、
  `url()` 由 Vite 资产图产出并改写、随后做作用域投影），文件名哈希仍取自
  最终文本；SSR 文本形态是唯一保留作者原字节的一侧。退役条件不变
  （server-only CSS 资产发现）。
- 处置：dev 半边已删（S-C1.3）；SSR 文本形态保持"保留为边界"，其删除
  条件是 server-only CSS 资产发现（剩余 S 收口项）。

### 5. `ShimStyleSheet`（SSR 侧 CSSStyleSheet）——保留为平台边缘

- 所有者：element core（`packages/element/src/internal/core/style-sheet.ts:12`
  `parseRules`、`packages/element/src/internal/core/style-sheet.ts:97`
  `ShimStyleSheet`）。
- 方向：运行期 `StyleSheetLike` 契约——浏览器委托原生 `CSSStyleSheet`，
  Node SSR 落到内存 shim，序列化器经 `cssRules` 读回规则。
- 平台缺口：受支持的服务端运行时（Node 24）没有可构造、可读
  `cssRules` 的原生 `CSSStyleSheet`。
- 退役条件：全部受支持服务端运行时原生提供该 API 之日，`ShimStyleSheet`
  与 `parseRules` 整段删除，`StyleSheet` 收敛为原生构造器别名。
- 处置：保留为平台边缘。

### 6. SSR 全局垫片——保留为平台边缘

- 所有者：router SSG build（`ssr-polyfills.ts`：CSSStyleSheet banner +
  customElements Map stub；`build-ssg.ts` 的 output banner 与 dev 虚拟
  入口装配）。
- 方向：构建期生成代码 → SSR 产物全局对象（`customElements.define` 在
  路由模块顶层执行，垫片必须先于一切 import 求值；stub 带
  `SSR_REGISTRY_STUB_MARKER` 支持 dev 重求值，#952/#965）。
- 平台缺口：Node 无 DOM 注册表与样式表全局；这是"浏览器原语在服务端
  缺席"的最小补丁，不是第二个实现。
- 退役条件：SSR 目标运行时原生提供 `customElements` + 可构造
  `CSSStyleSheet`（当前 Node 和 workerd 均缺少这些 DOM 全局；Deno 尚未实测），或路由模块不再在
  模块顶层 `define()`（设计变更）。
- 处置：保留为平台边缘。

### 7. 浏览器怪癖台账（#579/#604/#610）——保留为平台边缘

- 所有者：router morph client（`morph-webkit-fix.ts`、`form-enhance.ts`，
  模块头即"KNOWN-BROWSER-QUIRKS 反腐台账"）。
- 方向：客户端运行时 → 浏览器引擎差异。
- 退役条件（P5；各条目自带删除条件，条件到即删对应条目及其 workaround，无需另行
  评审；2026-10 现状条件未到，2026-12-01 #604 复测仍未满足）：#579 DSD 只由
  HTML parser 实例化，DOMParser 树保持惰性 `instantiateDsd()` 先于插入手动实例化
  → "所有引擎对 DOMParser 树实例化 DSD"即删；#604 WebKit 对 parser-inert 文档迁入
  shadow root 的元素永久跳过升级，`repairShadowUpgrades()` 重插补票 → "WebKit 在
  adoption 时升级此类元素"即删；#610 submit 事件并非每个引擎都 composed，文档级监听
  看不见 DSD 内表单，`attachSubmit()` 逐 shadow root 挂接 → "submit 全引擎
  composed（或表单不再住 shadow root）"即删。
- **#604 条件复测（2026-12-01，A18-03 pilot 2 复核；结论：未满足，保留 workaround）**：
  独立复核（`.codex-alpha18/reports/r10-verify-webkit.md`，结论 FAIL）在合格的三引擎矩阵（Chromium / Firefox / WebKit；确切构建号见
  [ADR-0188](../adr/ADR-0188-navigation-api-browser-floor.md)）上证明 WebKit 对三条真实产品 morph 路径仍需要补票——删除后嵌套自定义元素保持未升级：
  ① hydrated-island 替换，incoming DSD 内含已定义嵌套元素（s5）；
  ② morph 插入一个已定义的自定义元素宿主，其 DSD shadow 内容含已定义嵌套元素（s7）；
  ③ 同一插入路径，嵌套定义随 island 模块加载才落地（island-loaded hook，s8）。
  触发因子是 shadow root 的宿主为**未升级的自定义元素**：普通宿主会原生升级，
  `customElements.upgrade()` 与重插宿主都修不好，只有重插嵌套元素（即本 workaround）
  能修好；补票范围因而确在合格矩阵之内。所以"WebKit 在 adoption 时升级此类元素"这一
  退役条件在合格矩阵上**未满足**。r6 审计的 probe4/probe5（元素被直接 adoption 进
  **已存在的 live shadow root**）与新回归行的普通宿主 + late 定义形状都不在删除的补票
  范围内，不能作为条件满足的证据（更正记录见
  `.codex-alpha18/reports/r6-a18-03-lane-b-inventory.md` §0.2/§5）。
  删除尝试分支 `alpha18/platform-webkit` @ `6526e23e5`（A18-03 pilot 2）**未合入**，
  其"条件满足/已退役"表述不是主线记录，主线继续保留 workaround。
  永久回归钉：`packages/router/__tests__/morph-webkit-upgrade-pin.browser.test.ts`
  （chromium/firefox/webkit 26.4 三引擎上断言 upgraded/constructed/connected；把补票
  打桩为 no-op 时 webkit 的 s5/s7/s8 三行转红、恢复后全绿，控制行保证断言非空转）。
  复测日期：2026-12-01。
- 处置：保留为平台边缘。台账纪律已内建：条件到即删对应条目及其
  workaround，无需另行评审。

### 8. `@lit-labs/ssr` 全局 DOM shim——已删

- 所有者：router 第一方 Lit 渲染器（服务端入口曾以副作用首导入装配
  `installWindowOnGlobal`；渲染器适配、虚拟模块与 SSG 构建 CLI 曾装配
  同一事实）。
- 方向：服务端全局 DOM shim → Lit SSR 渲染通道。
- 存在原因：上游 `@lit-labs/ssr` 需要 DOM 全局；这是上游依赖的形状，不是
  我们自建的层。
- 退役条件：**已执行**。ADR-0152 2026-11-08 owner ruling 判定 WC 作为通用
  host base 不成立，第一方 Lit renderer 零兼容退役；两个公共入口、可选
  peer 依赖与对应测试已删除，编号 8 保留不复用。2026-09-16 修正案
  「Lit renderer mode is doctrine, not debt」及 2026-11-03 取代性修正案
  均只在 Git 历史与 ADR 正文中保留为历史记录。
- 处置：**已删**。

### 9. Nitro mount 适配——保留为平台边缘

- 所有者：router（`packages/router/src/nitro-mount.ts`）。
- 方向：Nitro 路由事件 → OpenElement 请求上下文； Nitro v3 fetch 原生，
  pre-v3 的方法/头/体翻译层已删，mount 只包运行期上下文。
- 存在原因：P5 明文的部署边界——"兼容只存在于部署边界，绝不渗入应用
  代码"；mount 被关在 `dist/server` 出口，对应用代码不可见。
- 退役条件：无（只要 Nitro 是受支持部署目标，此缝即产品面）。若 Nitro
  事件形状再变，改的是这一个文件。
- 处置：保留为平台边缘。

### 10. node:http `serveFetch` 适配——保留为平台边缘

- 所有者：router（`packages/router/src/internal/node-http.ts`）。
- 方向：`node:http` 请求 → 标准 `fetch(Request): Promise<Response>`
  派发（`start` CLI、fixture server 共用）。
- 存在原因：node:* 没有把 fetch 处理器暴露为服务器的单行原语
  （node 移植残留记录：内部文档，不发布，§5）。
- 退役条件：Node 原生提供 fetch-handler 服务器原语（或仓库放弃本地
  `start` 通道）之日删除。
- 处置：保留为平台边缘。

### 11. Workers `nodeCompat`（unenv）——保留为平台边缘

- 所有者：部署配置（`apps/saas/nitro.config.ts:16`、
  `tests/fixtures/router-nitro/nitro.config.ts:22` 同形）。
- 方向：Nitro Workers preset → Cloudflare 运行时（unenv 在产物
  `_libs/` 中垫 Node 内建）。
- 存在原因：Workers 无原生 Node 内建；边界闸
  `tools/repo/check-workers-boundary.ts` 白名单恰为 `node:process` 与
  `node:buffer`，任何再引入的 Deno API 或未白名单 Node 面直接 fail。
- 退役条件：Workers preset 的服务端模块不再触碰 Node 内建（当前两个
  白名单成员消失），`nodeCompat: true` 即可关掉，unenv 从产物消失。
- 处置：保留为平台边缘。

### 12. `Deno.Command` 形状仿真——已删（N-1 重塑，2026-10-13）

- 所有者：repo 工具（`tools/repo/node-command.ts`；重塑覆盖 27 个消费文件，
  横跨 `tools/repo`、`tools/lib`、`tools/release`、`www/tools`、
  `benchmarks/streaming` 与 element `__wtr__`）。
- 退役条件已执行：宿主已退（Deno），形状保持的理由随之失效。N-1 工具车道按
  "正式承认这些形状为本仓规范 spawn 助手、重写文件头删除 Deno 叙事"一路执行：
  - 删除 `denoStatus` 与整段 Deno.Command 叙事；模块头就地写明信号/退出码/
    中止/env/stdio 语义与理由；
  - `commandOutput` 与 `commandStatus` 合并为单一异步 `spawnCommand`（原二分只
    镜像 `.output()/.spawn()`，实现本就同体）；`commandOutputSync` 改名
    `spawnCommandSync`；全部调用点随改。
- **保留的契约（有意为之，非残余）**：信号杀进程仍报 `128 + 信号号`
  （SIGTERM→143）——`check-coverage.ts` 的 native-crash 重试以 ≥128 为界
  （#1278），`run-in.ts`/`gate.ts` 把 `code` 交给 `process.exit`（node 的
  `code: null` 会退出 0），release harness 的失败诊断也打印该值；env 合并、
  spawn 失败 reject/throw 的形状不变。依赖由新增契约测试
  `tools/repo/node-command.contract.test.ts`（退出码、SIGTERM/SIGKILL、中止、
  env、stdio、spawn 失败）钉住。
- 附带债务已清：abort 路径已在 Node 24 上重新验证——运行中与运行前中止均以
  `SIGTERM`/143 resolve（不 reject），正是 packed-consumer 超时 harness 依赖的
  行为。
- 处置：**已删**（形状仿真）；`tools/repo/node-command.ts` 作为一等 spawn
  助手保留（工具车道的一次机械重塑，本分支执行）。

### 13. TypeScript `ParserPort` 后端——保留为平台边缘

- 所有者：element 编译器（现 `@openelement/compiler`；
  `packages/compiler/src/internal/compiler/semantic-core/parse-module.ts`
  `typescriptParser`，语义核唯一解析缝，#1473）。
- 方向：TS JS 解析 API → 语义核 AST。
- 存在原因：语义核依赖 TypeScript 的节点、父节点关系、位置与诊断契约。
  隔离语法试验使用工作区安装的传递依赖 `oxc-parser`，成功解析了带标准 accessor
  装饰器的 TSX。其 ESTree 节点仍无法直接交给当前 TypeScript 节点判断和绑定分析。
  替代实现需证明同一语义与诊断契约，tsgo 原生 API 的替代路径仍待实测。
- 退役条件（双触发器取先到；已写在
  `packages/compiler/src/internal/compiler/semantic-core/parse-module.ts:11-19`）：TS 6 线
  JS-API 维护终止，或 oxc 标准装饰器宣告稳定——届时 `typescriptParser`
  换为 oxc/tsgo 后端实现，TS 实现随删，管线与诊断契约不动。
- 处置：保留为平台边缘（工具链适配器，触发器已写死）。

### 14. signal 引擎 Preact 适配——保留为平台边缘

- 所有者：element signal 模块（`packages/element/src/internal/signal/`，
  内建 Preact adapter，具名函数直接接入）。
- 方向：`@preact/signals-core` → 框架响应式原语。
- 平台缺口：Signals 尚非平台 API（TC39 提案阶段）。
- 退役条件：TC39 Signals 进平台（或替换内建引擎）
  之日，适配层随换。
- 处置：保留为平台边缘。

### 15. `@openelement/url-pattern-list` 维护 fork——保留为平台边缘（附评估结论）

- 所有者：router 路由核（`url-pattern-router.ts:20` 独一消费点；独立仓库
  `open-element/url-pattern-list` 维护 fork，npm 0.6.4，
  `packages/router/package.json`；供给链已有 provenance 闸
  `tests/fixtures/url-pattern-list-audit`）。
- 方向：URLPatternList（多模式优先级匹配数据结构）→ URLPatternRouter 索引。
- 评估结论（本任务对 issue #1559 候选 3 的回答）：**该包不是
  URLPattern 的 polyfill，Baseline 评估对它不构成退役条件。**
  `URLPattern` 本体在树中早已原生强制、fail-closed、无 polyfill——
  `url-pattern-router.ts:113-126`：缺失即 `TypeError`，注释明言"there is no
  polyfill fallback"（[ADR-0154](../adr/ADR-0154-alpha-baseline-removals.md)
  §1：`urlpattern-polyfill` 回退已删；URLPattern 平台支持 Chrome 73 /
  Firefox 115 / Safari 16.4，2026 年的受支持目标全部自带）。树里待查的
  `URLPattern` 派生只有一个方言归一函数
  （`route-pattern.ts:1-11`，Hono 风格路由语法 → WHATWG URLPattern
  语法，作者面向边界，平台无对应物）。
  `URLPatternList` 本身是产品语义（声明序 + 优先级 + 身份的批量匹配
  算法），平台没有对应原语，标准轨道上也无多模式匹配提案——
  [ADR-0152](../adr/ADR-0152-product-router-and-alpha-convergence.md)
  已定性："URLPattern remains the platform/polyfill grammar owner;
  none belong in the generic list library"。
- 退役条件：不是平台事件而是设计事件——路由核改为静态路径索引 +
  单模式回退之类的自持结构（#1324 语义重审），或标准轨道出现多模式
  匹配原语。在此之前它是算法库，不是待偿垫片。
- 处置：保留为平台边缘。

### 16. CEM 兼容分类——保留为平台边缘（产品互操作面）

- 所有者：router SSG（`cem-compat.ts` / `cem-scanner.ts`；文件名里的
  "compat" 指 third-party custom elements manifest 的兼容分类，不是
  平台垫片）。
- 方向：第三方包 CEM 文件 → 准入分类（ADR-0157 的 T0–T3 层级）。
- 退役条件：无近期的——CEM 是生态事实标准，读它是产品互操作承诺
  （[ADR-0157](../adr/ADR-0157-web-component-admission-tiers.md)）；
  仅当 CEM 规范形状变更时随之改写。
- 处置：保留为平台边缘。

### 17. 渲染器适配缝（native / lit）——已删（ADR-0152，2026-11-08）

- 所有者（历史）：router SSG（`packages/router/src/vite/internal/ssg/renderer-adapter.ts`
  ——生成入口对页面渲染运行时的唯一分叉点；lit 侧入口 `lit.ts` / `lit-ssr.ts`
  已随本项删除）。收敛后的单模式选择仍在该文件：`RendererMode = 'native'`，
  `selectRendererAdapter` 只接受缺省或 `'native'`，对已退役的 `'lit'` 值抛出
  显式迁移错误（ADR-0152 当日 owner ruling），其余值 fail closed。
- 方向（历史）：entry codegen → 渲染器运行时绑定；两模式共享应用语义，
  分叉曾仅在此缝。
- 退役条件：**已执行**——lit 分支随 ADR-0152 独立轨道退役（同 #8）于
  2026-11-08 删除：两个 lit 公共入口与可选 peer 依赖移除，生成入口、服务端
  运行时与客户端构建不再有 lit 分叉；`renderer-adapter.ts` 收敛为 native
  单模式并保留对 `'lit'` 的显式退役拒绝作为迁移信号。native 侧没有可退的
  垫片——它是主产物，不是兼容层；原文「教义，非债」的定性已被 2026-11-03
  取代性修正案推翻，不再有效。
- 处置：**已删**（lit 分叉）；native 选择缝为长期主产物，不再是登记簿意义上
  的垫片。

### 18. legacy 虚拟入口 id（`virtual:open-hono-entry`，ADR-0152）——部分退役

- 所有者：`packages/router/src/vite/plugin-virtual-modules.ts`。原虚拟 ID 仍是开发
  SSR 入口协议的一部分。生产构建的空触发器使用独立的虚拟 ID，第三阶段的
  SSR 编译使用自己的入口和输出目录。
- 已移除行为：构建不再扫描输出目录并按文件名前缀删除产物。生成 bundle 时，仅
  对确知只含私有触发模块、无执行代码且没有其他 chunk 引用的入口停止发射。
  若该入口声明了独立 source map，仅移除其对应的 bundle 资产。
- 证据：`packages/router/__tests__/build-trigger-artifact.test.ts` 从 Router CLI
  和 Vite CLI 实际构建，检查自定义文件名、两个输出目录、Vite manifest、业务
  sourcemap、公开产物及 `emptyOutDir:false` 时的既有文件。无法确认所有权的
  chunk 保留。
- 退役条件：开发 SSR 入口协议迁移后，才可删除旧虚拟 ID。当前没有改名。

### 19. Part Program 执行器（旧执行后端）——**已退役**（2026-11-25，`8d5058891`）

- 所有者（历史）：element runtime（~~packages/element/src/internal/compiled/facade-host.ts~~
  与 class lane 同一变更集删除；生成 lane 的 shell 改为 `generated-element/shell.ts`
  自行 mount/claim，`leaf-runtime.ts` 是叶子端的闭合集合，从不导入这些端点）。
- 方向（历史）：编译器产物（`__compiledProperties` / `__partProgram`）→ 公开基类的
  live element 行为。
- 存在原因（历史）：alpha.15 及以前唯一的执行后端；ADR-0174 接受下一代
  mount/claim/update/dispose 的直出路径，同时明示"旧执行器尚未退役"。生成叶
  路径接入产品入口后，这条后端不再是产品实际运行的路径。
- 退役条件：**已执行**——M08 的 SSR→claim 与 per-phase 等价（S/K/U/D）签收且生成叶
  路径接入产品入口后，执行器随 class lane 在同一变更集删除（Alpha16，2026-11-25，`8d5058891`）；
  `__partProgram` 的公开基类消费面与对应 README/公开说明同时移除。孤儿模块
  （`stream-state.ts`、`runtime/error-boundary.ts`）由 `vp-pack` 的“has no packed .js”
  门禁抓出并一并删除。
- 处置：**已删**（Alpha16，2026-11-25）。

### 20. Class authoring API（旧作者面）——**已退役**（2026-11-25，`8d5058891`）

- 所有者（历史）：element 作者面（~~packages/element/src/open-element-implementation.ts~~
  的 `OpenElement` 基类是唯一根；`open-element-configuration.ts` /
  `error-boundary.ts` 继承它，随 class lane 删除；`base.ts` 当时保留为 entry
  子路径，Alpha17 已随 `./base` 退役，见 ADR-0184）。
- 方向（历史）：authoring 源（class + decorator）→ 编译期产物 → 上述执行器。
- 存在原因（历史）：alpha.15 的公开作者面。ADR-0173 第四轮修正案（2026-11-03，
  D-O3 取代）批准了**零兼容退役、不建迁移适配器**。
- 退役条件：**已执行**——Alpha16b 的 C-1（size attribution）与 C-3（base codegen）
  能力清单覆盖证据落地，starter/docs 完成迁移（`docs/architecture/tsx-author-candidate-contract.md`
  从候选转正），class lane 随后在 Alpha16 删除（2026-11-25，`8d5058891`）；公开面只保留
  Native Custom Element 边界，不留适配器。
- 处置：**已删**（Alpha16，2026-11-25）。

### 21. 生成宿主注册对（M11 垂直切片）——条件到即删

- 所有者：router server-runtime 注册守卫（`installSsrRegistryGuard` 是唯一写者）。
- 方向：编译器 `ssrHostExport` → 生成入口静态命名导入 → `registerSsrIsland(tag, ctor, host)` 原子配对 → 元素序列化器在嵌套回调里按 tag 取回 renderer。
- 存在原因（历史）：Alpha16 之前生成元素没有 `__partProgram`，旧执行器路径无法为其提供 SSR，配对表因此成为最小载体。`__partProgram` 与旧执行器已在 Alpha16（`8d5058891`，见 §19）同一变更集删除，今天生产源码里已不存在该符号——它只留在测试的否定断言与散文中。配对表留存至今的理由只剩后半句：它是让请求期渲染不必读模块形状（C07 禁止的模式）的最小载体。
- 退役条件（2026-12-05 重写；原条件已过期）：原文写的是"配对表随旧执行器一起删除"，但旧执行器已在 Alpha16（`8d5058891`，见 §19）删除而配对表留存，那条共删事件**已经发生且未带走配对表**，条件无法再触发。现条件为一条可独立执行的消费者对比：
  1. 触发器：**出现一条不读 `SSR_REGISTRY_GENERATED_HOSTS` 的请求期 renderer 路径**——即 `packages/element/src/internal/compiled/server/generated-host-renderer.ts:81` 改为从编译产物 / 静态 import 取得 host renderer，而不再做注册表查找；当前候选上不存在该路径。其前置条件（P1 检查器在全部适用生产工件上于同一 clean SHA 判 MET，`tools/repo/check-browser-entry-graph.ts`）持续成立而非触发器。触发后在同一变更集删除：`packages/router/src/vite/internal/server-runtime/security.ts:160-197`（`clearPair` + `registerIsland`）、`packages/router/src/vite/internal/server-runtime/app.ts:328`（`installSsrRegistryGuard` 装配）、`__registerSsrIsland` 的发射点 `packages/router/src/vite/internal/ssg/entry-ssr-registration.ts:79`、`packages/router/src/vite/internal/ssg/entry-ssr-registration.ts:94`、`packages/router/src/vite/internal/ssg/entry-ssr-registration.ts:136` 与 `packages/router/src/vite/internal/ssg/entry-orchestrator.ts:365`、标记 `packages/protocol/src/registry-markers.ts:54`，以及读者 `packages/element/src/internal/compiled/server/generated-host-renderer.ts:11` 与 `packages/element/src/internal/compiled/server/generated-host-renderer.ts:81`（该标记属 `@openelement/protocol` 公开面，删除需 `interface:snapshot:write`）；核验为 `gate:source` + `gate:packed` 在同一 SHA 绿。
- 处置：条件到即删。

### 22. 私有实例保留账本——条件到即删

- 所有者：element 生成元素运行时（`packages/element/src/internal/compiled/generated-element/shell-state.ts` 直接导入 `abortInstancePass`/`releaseRetainedChildren`；编译器发射模块经 `packages/element/src/internal/compiled/leaf-runtime.ts` 调用账本函数）。
- 方向：生成根 mount/claim 打开一次 pass → `retainChildInstance` 记条目 → 结构性/引用位点显式 release；销毁期 `releaseRetainedChildren`。
- 存在原因：ADR-0173 要求 setup 只跑一次、断连不重跑，而发射代码在 reconnect claim 时会重算 setup 局部；账本是让保留语义有单一所有者的最小运行时。
- 退役条件：预编译分发取代当前发射式保留计划，且编译器不再发射对账本的 import（`gate:source` 绿）。
- 处置：条件到即删。

### 23. browser-entry-graph 观测工件与检查器——temporary by intent

- 所有者：Router 客户端构建的观察者是唯一写者。工具使用同一个工件读取器和 Router 的图判定。
- 方向：客户端构建 → `<clientOutDir>/.vite/oe-browser-entry-graph.json` → `test:p1` 检查 Site 和 SaaS 的 MET/VIOLATED/UNPROVEN。参考 starter 的发布检查测量实际交付字节，打包 UI 检查保留其构造器归属断言。
- 存在原因：P1 要求从实际 chunk 图重算旧执行器可达性。图缺失或损坏时为 UNPROVEN，执行器实际进入图时为 VIOLATED。字节预算和构造器归属各有独立的失败信号。
- 退役条件：如由其他正式检查接替 `test:p1` 的图验证，先对实际 Site 和 SaaS 构建重放三种判定，再删多余的 CLI。工件为 Git-ignored 构建输出，不进入发布面。
- 处置：**条件到即删**（与汇总表第 23 行一致；2026-12-05 更正——此前正文末尾写的是裸"保留"，与表行的 `条件到即删` 不一致）。读取与判定已统一；条件尚未到，因此目前仍执行 Site/SaaS 图验证的 CLI 继续保留，条件到时即删。

### 24. server-rendered shadow island 缺少 producer 的拒绝——条件到即删

- 所有者：router SSG island style admission（`packages/router/src/vite/internal/ssg/island-scanner.ts` 调用 `packages/router/src/vite/internal/ssg/island-style-admission.ts` 的 `admitIslandStyles`）。
- 原退役条件（已满足）：GH #1800 落地 shadow 样式 link 载体、且 shadow-root
  生成岛带 `styles` 能构建并渲染；随后 client-only 半边也准入。
- **退役动作**：[迁移矩阵历史记录](https://github.com/open-element/openelement/blob/03e1e07e2eb87d703a9e8efbc56e6108f91472e9/docs/architecture/alpha16-class-migration-matrix.md#L1442)
  中的 “the shadow style carrier exists; the authoring face said otherwise”。
- **退役时的事实**：DSD 样式 link 载波已落地 —— 编译器在宿主 producer 上发出类型化
  `styleLinks` 通道，`serializeGeneratedElementHtml` 在模版内写出规范 marked
  `<link>` 前缀；构建扫描对 `producer` 身份 + root `shadow` **准入**（原先是拒绝）。
  作者面（`defineIslandConfig`）此前仍以"载波未接"为由拒绝同一组合，已一并改正 ——
  这正是该 shim 记录要防的两面读同一事实却答案相反。
- **保留的部分**：`missing-producer` 情形仍 fail closed。那是**诚实的**情形 ——
  没有模版可以声明样式表，接受声明才是静默丢失。它与原 shim 的方向不同：原 shim
  拒绝的是"shadow root 一律拒绝"，现在拒绝的是"没有模版的 shadow root"。
- 证据：`island-styles.test.ts` 的准入行（原拒绝行已改写并写明原因）、
  `generated-light-styles.test.ts`、`@openelement/create` 3 files / 68 tests。
- **2026-11-20 追加：`missing-producer` 的范围再收窄一次。** client-only
  （`ssr: false` / `hydrate: 'only'`）的 shadow island 不再需要 host producer：
  浏览器自建 root，编译器为同一 `styles` 声明发出真实模块图 import，shell 用
  `CompiledStyleScope` 采用 sheet。因此扫描对 client-only 的 `missing-producer`
  **准入**，该拒绝只剩 server-rendered 无 producer 一种诚实情形。
  证据：`island-styles.test.ts` 的新增准入行、`generated-element.client-styles.test.ts`、
  element-browser `client-only-styles.test.js`（真实浏览器 computed `:host`）。
- 退役条件（更正，2026-12-05）：三处活抛点都失去存在理由后才删码——`island-style-admission.ts` 的 `missing-producer`（情形一：server-rendered shadow 生成岛声明了样式而 leaf 没有 DSD host producer）与 `lane-refused`（情形二：跨模块组合 #1847，单模块扫描无法证明 producer），以及 `package-component-styles.ts`（情形三：组合预编译组件包、样式表落在 server-rendered shadow root 上的岛）。情形一、三需 server-rendered 生成岛全部获得 producer，情形二需扫描能为跨模块组合证明 producer。
  `island-scanner.ts` 只是调用点，不是抛点；ADR-0181 P5 的退役文本未随 2026-11-20 的收窄改写，以本节为准。`OE_ISLAND_STYLE_SHADOW_UNWIRED` 是公开错误码，未经所有者另行批准不得删除。

### 26. rolldown-vite `buildStart` 诊断先行垫片——**已退役**（Alpha19）

- 所有者：Router 构建诊断。原扫描器在抛出前通过 `reportScanFatal` 打印并登记 fatal，防止 CLI 只显示误导性的下游 SSG 失败。
- 退役条件：**已执行**。最低与锁定的 Vite 版本都能将扫描错误送达 CLI，同时阻止失败后的后续阶段。
- 退役证据：Vite 8.0.0 和 8.1.6 的原生构建错误都保留 `pluginCode`、源位置和 `cause`。失败后两版都会调用 `buildEnd(error)`，随后调用 `closeBundle(error)` 和第二次不带错误的 `closeBundle`。生产插件保留失败状态并跳过后续阶段，原错误继续到达 CLI。
- 处置：**已删**。扫描器直接抛出错误，CLI 从 `open:core` 的 `buildStart` 错误恢复诊断。独立的 warning、编译器记录和真正的空路由错误守卫保留。消费端见 `packages/router/__tests__/error-qualification-matrix.test.ts`。

### 27. #1558 前已发布产物的样式边兼容读——**已退役**（Alpha17）

- 所有者：原 Element 编译器的类产物样式边解析。
- 退役条件：旧类组件模型退出支持范围。**条件已满足**，Alpha17 已删除兼容读。
- `__partProgram` 类产物的 `static styles` 解析及构建、开发期注册路径随旧组件模型退役。
- 生成式组件通过 `IslandConfig.styles` 声明样式。打包模块仍携带编译时确认的类名候选项。

### 28. `registerOpenUi` published-API 空操作垫片（`@openelement/ui`）——**已退役**（2026-11-20）

- 所有者：`@openelement/ui` 的 published-API 面（`packages/ui/src/index.ts` 的
  `registerOpenUi` 导出及其 `register.ts` 实现）。
- 退役条件：`@openelement/ui` 不再发布该 export / 全部消费方改用 generated entry，
  **或**随下一次 breaking alpha 删除（该 export 属 experience-edition 面，不需要
  兼容适配器）。**条件已满足**：Alpha16 线就是那次 breaking alpha。
- **退役动作**：Alpha16 线（本条线）。~~packages/ui/src/register.ts~~ 删除，根
  导出与模块文档示例同步移除，packaged-consumer harness 不再调用它。
- **依据**：该 shim 自己写的第二个退役条件——"或随下一次 breaking alpha 删除（该
  export 属 experience-edition 面，不需要兼容适配器）"。alpha.16 是那次 breaking
  alpha，所以不等"全部消费方改用 generated entry"这条更慢的条件。
- **退役时的状态**（删除前的实测）：`packages/ui/src` 中 `extends OpenElement` 计数
  **0**，函数体为空，`registerOpenUi` 只出现在自身声明、根导出、文档示例与
  packaged-consumer harness 四处——即一个**纯兼容面**。
- **同步更新**：`docs/release/public-interface-snapshot.json`（diff 恰为删掉
  `registerOpenUi` 一个符号 + shape hash）、`packages/ui/__tests__/smoke.test.ts`
  （原"空注册表且幂等"行改写为"该面已退役而非仅空"，并仍断言每个元素由构建注册）。
- **不是缺口**：六个 first-party 元素依旧各自导出并通过构建自行注册；删除的是一次
  空调用，不是任何元素。

### 29. 客户端路由导航驱动回退（History API）——**已退役**（A18-03 P1，2026-11-30，ADR-0188）

- 所有者（历史）：router 客户端导航驱动缝（`packages/router/src/navigation/adapter.ts`
  的 driver 联合与 `typeof navigation !== 'undefined'` feature detect；回退实现
  `pushstate-fallback.ts` 已随本项删除，seam 现由
  `packages/router/src/navigation/navigation-api.ts` 的单一 Navigation-API driver 承担）。
- 方向（历史）：无 Navigation API 的引擎上的地址栏传输——history pushState/
  replaceState 加 popstate（history 模式）/hashchange（hash 模式）；有 API 时由
  原生 driver 接管。
- 退役条件：**已执行**——所限定引擎矩阵（Chromium / Firefox / WebKit；确切构建号
  记录在 [ADR-0188](../adr/ADR-0188-navigation-api-browser-floor.md) 的合格矩阵里）
  全部原生提供 Navigation API 且 `intercept`
  可用（A18-03 lane A probe，`reports/r6-a18-03-lane-a-evidence/`），feature
  detect 在该矩阵上恒选原生 driver，于是回退是矩阵上的死代码；owner 批准把
  「engines with the Navigation API」定为浏览器下限（ADR-0188，与 ADR-0154
  的 native-URLPattern-only 立场同一读法）。A18-03 P1 删除该文件、driver 联合/
  feature detect 与 client-router 的 fallback-only 分支；hash 模式的运输随之
  迁到 `navigation.navigate('#…')`，由新增三引擎浏览器行钉住（route commits、
  非路由 fragment 原生滚动、无 router change/guard）。
- 保留的契约：路由匹配、guard、导航状态机（latest-wins、browser-landing
  dedup、guard-veto restore）与公开 `RouterMode` / `router-client` 导出不变；
  无 payload 增量、无新增 runtime；下限语句记录在
  [router-and-server-runtime.md](./router-and-server-runtime.md)。
- 处置：**已删**（A18-03 P1；[ADR-0188](../adr/ADR-0188-navigation-api-browser-floor.md)）。

### 30. `acceptPendingIslandEvent` 的 legacy 无声明标签分支——条件到即删

- 所有者：element 编译运行时（`packages/element/src/internal/compiled/runtime/pre-upgrade-event-path.ts:174` 的 `acceptPendingIslandEvent`）。唯一调用点是 `packages/element/src/internal/compiled/runtime/pre-upgrade-capture.ts:230`，即 `ensurePreHydrationClickCapture` 安装的 accept 闭包。
- 方向与存在原因：升级前交互捕获的准入过滤 → 有界待定池（`preUpgradePendingRecords`）。`declaredTags` 为空时函数回落到 dash 启发式（对 composed path 上每个节点跑 `isIslandHostTag`），让内核级调用方与旧的、不传 tags 的 `ensure()` 调用继续工作。这不是死代码：`packages/router/src/vite/internal/ssg/document-islands.ts:65` 以 `document-islands.ts:35` 建的 `tags` 调用 `ensurePreHydrationClickCapture`，而**任何零 island 页面上该数组为空**，于是 `hasDeclared === false`，legacy 分支就是那条页面上的生产路径。`catch` 分支同理——严格模式 fail closed（不让无法解码的事件占用有界队列），legacy 模式保留"不确定即捕获"的旧规则。
- 退役条件：`startDocumentIslands` 要么总是传入非空声明集，要么在零 island 页面上不再安装捕获。两者之一成立时，删除 `packages/element/src/internal/compiled/runtime/pre-upgrade-event-path.ts:192-199` 的 dash 启发式回退与 `packages/element/src/internal/compiled/runtime/pre-upgrade-event-path.ts:200-204` 的 legacy `catch`（严格模式 fail-closed 分支保留）。删除时须同时复核 `packages/element/src/internal/compiled/runtime/pre-upgrade-capture.ts:136-139` 与 `pre-upgrade-capture.ts:206-207` 两处描述该行为的文档注释。
- 处置：条件到即删。

### 31. legacy head 通道与 opt-in `criticalAssets` 通道并存——条件到即删

- 所有者：router Vite 插件配置期（`packages/router/src/vite/plugin-config.ts:87` 的 `computeHeadExtras` 是唯一汇合点）。
- 方向与存在原因：构建配置 → 文档 `<head>` 字节；`computeHeadExtras` 把 legacy 通道 `buildHeadExtras`（`packages/router/src/vite/head-injection.ts:151`）与 opt-in 通道 `buildCriticalHeadExtras`（`packages/router/src/vite/internal/ssg/critical-assets.ts:394`）拼成同一份不可变文档工件，不引入任何运行期 renderer 或客户端回退。alpha.4 引入 opt-in `criticalAssets` 时为不破坏既有应用而保留 legacy 通道；`critical-assets.ts:392` 与 `critical-assets.ts:407-409` 记录同一两层状态。同源但**有意**的两层扫描器不是本条的删除对象：`packages/router/src/internal/head-safety.ts:374` 的 `assertAllowlistedHeadFragment` 对**路由期**通道（loader data / params / query 可达的 `head.dangerouslyHeadFragments`）做整片 meta/link/style allowlist 扫描并拒绝，而配置期通道（`headExtras`、`inject.headFragments`）保留较窄的 script/style 谓词——因为配置期输入是构建配置而非请求数据（`head-safety.ts:359-372`）；这两层是刻意的威胁模型分层，随本条一起迁移，不是同一个 shim。
- 退役条件：`criticalAssets` 成为唯一 head 通道（或 `buildHeadExtras` 改写为 `criticalAssets` 的一个预设），且 `apps/` 与 `examples/` 下全部应用迁离 `headExtras` / `inject`。
- 处置：条件到即删。
