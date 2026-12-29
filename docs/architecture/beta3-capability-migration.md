---
status: locked
topic: Beta 3 capability migration and single ownership
summary: Locked disposition and unique owner per capability under beta3-spec D1-D8; deletion executes at Checkpoint 3.
---

# Beta 3 能力迁移与唯一所有者表

权威来源：[beta3-spec.md（锁稿，Single Source of Truth）](./beta3-spec.md)。
本表只回答「谁唯一拥有、删还是留、何时执行、拿什么验收」，不新增裁决。
删除轮次在 Checkpoint 3（D8）已执行；旧实现、旧入口与旧站点已按本表删除，
当前树即删除后的候选树，下表保留每项的唯一所有者与验收证据。Checkpoint 0–2
的迁移过程见 [beta3-spec.md](./beta3-spec.md) 与 Git 历史。

## 唯一所有者与处置

| 能力 | 唯一所有者 | 处置 | 检查点 / 验收 |
| --- | --- | --- | --- |
| 信号、生命周期、WCCG Context、`trustedHtml`、错误遥测 | `@openelement/element` 根入口 | 保留，签名以锁稿七.1 为准 | CP2 原型；类型消费者 |
| JSX 编译、活/静推导、DOM claim、SSR、构建账本 | 私有 `_compiler` 内嵌 `element`（`./vite`、`./package` 携带） | 保留实现，停发独立包；公开 `.d.ts` 类型闭包 | CP2 原型①、仓外 tarball |
| 共享类型、URL/HTML 安全规则 | 私有 `_protocol` 内嵌，规则唯一实现 | 私有化，零 `workspace:*`/未发布包引用 | CP2 三包闭包 |
| `element/html`、`./jsx-runtime`、`./jsx-dev-runtime`、types-only `./css-modules` | `element` | 保留；`element` 作者入口共 7 个（`.`、`html`、`vite`、`package`、两 jsx-runtime、types-only `css-modules`） | 快照 Diff |
| `authoring`、`lifecycle`、`build-utils`、`server`、`logger`、`document-services`、`internal/*` 等旧/内部子路径 | `element` 私有实现或根入口 | 逐项删除或迁入 `./internal/*`，不作为作者公开 API；生成代码只引用公开入口或声明的内部 ABI | CP3 删除；快照 Diff |
| 文件路由、布局、错误页、loader/action、`staticPaths` | `@openelement/router` 根入口 + `./vite` | 保留；唯一配置入口 `openElement({...})` | CP2 Oros 切片 |
| HTTP 原语、客户端导航 | `router/http`、`router/client` | 保留，纯 WinterCG `Request`/`Response` | 独立 HTTP 消费者 |
| 中间件与安全头 | `router/middleware` + 应用 `app/middleware.ts` | 保留组合与 `cors`/`csp`/`securityHeaders` 等；见 D3/D4 | CSRF 全矩阵 |
| Hono 引擎 | `router` 内部（`wintercg.ts` 封装）；显式 opt-in `router/hono` adapter | 保留内部实现、默认开；默认面零 Hono 类型泄漏、默认模板/应用 `package.json` 不进 Hono；`./hono` 仅作应用自有 Hono app 的显式 opt-in 例外，`--http=hono` 是唯一声明 Hono 的 starter 模式；1.0 前可内部替换（D6） | 快照查 Hono 类型；生成入口审查；默认/opt-in 模板依赖断言 |
| Lit 渲染器 | `router/lit`、`router/lit/hydrate` | 可选保留、非默认开、可选 peer；与 Element native 并列收编 | peer 有/无双验收 |
| 表单与渐进增强 | `router` 的 `<Form>` | 唯一公开 API；`data-open-enhance` 仅内部 wire 属性（D5） | 无 JS + 增强双路径 |
| `defineElement(Comp, options)` | `element` 根入口 | 第二层唯一逃生舱（D2） | 快照 Diff |
| `definePage`、`defineIslandConfig`、`defineConfig`、`openPipeline` | 无 | 彻底删除，零兼容债（D2）。当前候选四项均已从作者面删除：`defineIslandConfig` → 纯对象 `export const openElement = { ... }` sidecar；`definePage` → direct function page（内部 `@openelement/router/internal/page` helper 非作者导出）；`defineConfig`/`openPipeline` 已删 | 候选快照不得含四项导出；旧词仅保留迁移指南/Changelog/历史 ADR 与拒绝诊断/测试 |
| 嵌套 `routes/_middleware.ts`、`app/islands/`、`_app`/`_404`/`_500` | 无 | 删除并由 `OE-MIGRATE-001/002` 拦截指路（D3）。当前候选：默认岛屿目录已切到 `app/components/`，`app/islands/` 默认报 `OE-MIGRATE-002`；嵌套/根 `_middleware.ts` 统一报 `OE-MIGRATE-001`，只保留 `app/middleware.ts` + 路由/布局 `export const middleware` | 路由诊断测试；`directory-contract.test.ts`；全仓目录迁移 |
| `<oe-c is="...">` 统一宿主 | 无 | 放弃；活组件用自主 Custom Element 标签（D7） | CP2 原型① |
| Tailwind / 样式扫描 | 应用侧官方 `@tailwindcss/vite`；Light DOM 显式 CSS import | 编译器零 PostCSS/候选扫描；DSD 共享样式 URL 方案待 CP2 定案 | CP2 原型③ |
| `@openelement/compiler`、`@openelement/protocol` | workspace 私有包 | 停发、内嵌打包 | CP2 闭包 |
| `@openelement/ui` | 无 | 已删除（P5）：停发且无历史用户，源码、构建任务、测试 fixture 与活跃引用全部清理，历史保留在 Git；核心能力已迁入测试或退役，不出 `examples/design-system` | CP3 |
| `@openelement/create` | Create | 仅 `bin`，零库子路径导出 | 隔离安装 Starter |
| Oros 内容引擎 | Phase 2 独立 `@openelement/oros` | 只准用 beta.3 公开 API，禁内部路径 | CP2 最小切片先行 |
| 官网 `www/` | Phase 3 | 双语重建，指标读同版 `oe-ledger.json` | Phase 3 |

## D1–D8 落点

| 裁决 | 本表落点 |
| --- | --- |
| D1 诚实划界 | 编译器行 + [spec/02](../spec/02-compiler-grammar.md)：纯函数放开，响应式控制流受 `OE-GRAMMAR-*` 约束，不宣称任意 React 代码照单全收 |
| D2 唯一 `defineElement` | 上表删除行；`definePage`/`defineIslandConfig`/`defineConfig`/`openPipeline` 候选均已全删，作者页面统一为 direct function page |
| D3 删嵌套中间件 | 仅 `app/middleware.ts` + 路由 `export const middleware` |
| D4 静态页护栏 | `render='static'` 挂 `middleware` 编译报错；安全头/CSP 构建期分离 `_headers` |
| D5 `<Form>` 唯一 API | `data-open-enhance` 降内部 wire 属性 |
| D6 Hono 内部封装 | 默认面纯 WinterCG、零 Hono 类型泄漏、默认模板/应用不依赖 Hono；`./hono` 仅作为应用自有 Hono app 的显式 opt-in adapter |
| D7 自主标签 | 弃 `<oe-c is="...">`，原生 `customElements.define` 升级 |
| D8 检查点顺序 | CP0 治理 → CP1 先绿打回滚点 → CP2 原型/Oros 切片 → CP3 大删除；不得跳步先删 |

## 新轻门禁与候选快照 Diff（现状、差距、轻量补法）

现状（2026-12-29 复核）：`tools/repo/gate.ts` 的 `source` 描述符含
`snapshot` 阶段（`check-public-interface-snapshot.ts`）与 `lint-docs`
阶段（markdownlint + `check-seams.ts`）；`release` 描述符 `boundaries`
阶段同样跑 seams 与快照检查。快照按作者公开面与内部 ABI 分账为两个由同一脚本
同源生成、同时校验的文件：

- `docs/release/public-interface-snapshot.json`（schema 3）只含三包
  （element/router/create）的作者公开入口；每个入口记录完整的
  `publicShapeSha256` 与逐符号 shape 摘要（`publicSymbolDigests`），当前约 27 KB，
  在 ≤ 60 KB 参考量级内。
- `docs/release/internal-abi-snapshot.json`（schema 1）只含 `./internal/*`
  内部 ABI 入口及其完整 `publicSymbols`，当前约 177 KB / 236 symbols。

当前字节数以每次运行检查脚本输出的分账统计为准。作者公开入口已按 ADR-0205 及
明确例外收口：element 7 个（`.`、`./html`、`./vite`、`./package`、
`./jsx-runtime`、`./jsx-dev-runtime`、types-only `./css-modules`）、
router 9 个（`.`、`./vite`、`./client`、`./http`、`./middleware`、`./lit`、
`./lit/hydrate`、`./vite/http`、显式 opt-in `./hono`）、create 仅 `bin`
（零库 exports）。包清单仍保留生成代码/内部 ABI 入口
（element 8 个：`./internal/server`、`./internal/document-services`、
`./internal/build-utils`、`./internal/logger`、`./internal/security`、
`./internal/style-sheet`、`./internal/compiled/*`；router 4 个：
`./internal/server-runtime`、`./internal/document`、`./internal/nitro-mount`、
`./internal/page`），
它们不是作者 API，已从 `public-interface-snapshot.json` 移到
`internal-abi-snapshot.json` 分账。打包后的 Element 还会
生成 `./internal/_protocol/*` 与 `./internal/_compiler/*` 两个通配入口承载内联的
私有 Protocol/Compiler 实现（见 element README），同样不是作者 API，且不进入
公开接口快照。

差距：快照检查器只做逐字节比对（漂移即报错、`--write` 重新生成），
不输出「新增/删除符号」语义 Diff、不查禁用名
（`definePage` 等、Hono 类型泄漏）、不报体积；锁稿 ≤60 KB 仅为审查
参考量级，当前无任何门禁计量。seams 已在 Checkpoint 0 冻结并随 CP3 同步
迁移/退役行（见 [seams.md](./seams.md)）；`check-seams.ts` 仍在 `source` 与
`release` 门禁中执行，当前 181 行全部 guarded，不要从门禁移除。

轻量补法（文档流程，不做大工程）：每次候选快照更新必须附 Diff 说明——
先 `node tools/repo/check-public-interface-snapshot.ts` 确认漂移，
`--write` 后用
`git diff --stat docs/release/public-interface-snapshot.json docs/release/internal-abi-snapshot.json`
与 `git diff` 逐项列出新增/删除的包、子路径与符号，记录更新前后两文件各自的
字节数并对照公开面 ≤60 KB 参考量级说明差距；删除轮次（CP3）另查禁用名零残留。
语义 Diff 脚本与体积门禁待 CP1 跑绿后另行立项，不在 CP0 扩张。
