---
status: active
topic: Shim inventory — maintenance companion
summary: The shim registry's English contract summary, audit exclusions, retirement history and platform catch-up review mechanism; maintenance companion to the shim inventory.
---

# Shim 登记簿维护：英文摘要、排除项、注销史与复审机制

维护页 of [the shim inventory](./shim-inventory.md)：登记表、逐条详情与机器面说明在
盘点页；本页保存盘点页之外的英文契约摘要、审计排除项、注销史与复审机制。

## English summary

`shim-inventory.md` is the P5 shim registry: every compatibility layer,
adapter and polyfill in the tree, with its owner, direction, reason to exist,
retirement condition and disposition. Dispositions are a closed set — **delete
now** (`现在删`), **delete when the condition lands** (`条件到即删`), **keep as a
platform edge** (`保留为平台边缘`) — plus `已删` for a retirement that has already
executed. A registered shim without a written retirement condition is a defect.

`tools/repo/check-shims.ts` (`@openelement/tools-repo#shims:check`) reads the
[shim inventory](./shim-inventory.md) in `gate:source`: every row's location must exist and be Git-tracked (or be
struck through and absent, for an executed retirement), every row must have a
detail section carrying an owner and a non-empty retirement condition, and every
`path:line` citation must stay inside its file. The full English translation of the
registry prose is an alpha16 candidate; the inventory's summary table is the
machine-checked contract today.

方向一栏回答"谁写、谁读"——P8 接缝（见
[seams.md](./seams.md)）在跨界工件上有常驻守卫测试；本表
回答的是另一个问题："这块代码为什么还活着、平台/工具链追上来时删什么"。
两表互补，不重复登记守卫。

盘点基线：alpha10（`ca4671c75`），2026-10-07，工作树干净。扫描范围：
`packages/ tools/ www/ apps/ tests/` 全量源码，关键词 shim / polyfill /
adapter / compat / fallback / 退役 / "Delete when" / deno；再对每处命中
逐个读码定性。

## 登记史与注销记录

（2026-11-06 追加：第 3 项「CSS 双适配器」已注销——惰性的
`nativeSheetAdapterModule` 生成器与 `NATIVE_CSS_MODULE_SCRIPTS` 判定常量一并
删除，`style-assets.ts` 只发 fetch 一种形态；双适配器不复存在，因此不再是
待退役垫片，整行与详情小节一并移除。ADR-0164 附录 B/C 保留为支持矩阵的
历史证据。编号 3 留空不复用，避免历史引用错位。）
（2026-11-08 追加：第 8 项「`@lit-labs/ssr` 全局 DOM shim」已注销——
ADR-0152 当日 owner ruling 判定第一方 Lit renderer 零兼容退役，两个公共
入口与可选 peer 依赖一并删除；该 shim 随入口消失，不再是待退役垫片。
编号 8 保留在表中并标记「已删」，不复用。）
（2026-11-08 追加：第 17 项「渲染器适配缝（native / lit）」的退役条件同日
到期并执行——lit 侧入口 `lit.ts` / `lit-ssr.ts` 随第一方 Lit renderer 零兼容
退役删除，生成入口、服务端运行时与客户端构建只保留 native 分叉；
`renderer-adapter.ts` 收敛为 native 单模式，并对已退役的 `'lit'` 值显式抛出
迁移错误（迁移信号，不是兼容窗口）。该行标记「已删」，编号 17 保留不复用；
native 选择缝是主产物，不再作为垫片登记。）
（2026-11-28 追加：第 19/20 项原记的 class lane 删除日期 2026-11-22 与提交
不符——删除提交是 `8d5058891`（#1805），提交日期 2026-11-25；表格与详情小节
的退役日期已按该提交更正，退役事实与条目内容不变。）
（2026-11-30 追加：新增第 29 项并标记「已删」——A18-03 pilot P1 执行了
客户端路由导航驱动回退的退役（owner 批准的浏览器下限「engines with the
Navigation API」；ADR-0188）：`pushstate-fallback.ts`、driver 联合与
feature detect、client-router 的 fallback-only 分支同批删除，hash 模式的
运输迁到同一原生 driver 并由三引擎行钉住。本行是退役执行记录，不是新增
待退役垫片。）

## 审计中排除的非垫片（避免下次重查）

- `jsx-runtime.ts` / `jsx-dev-runtime.ts`：标准 JSX runtime 入口点，
  平台形状本身。
- `createRuntimeAdapter` / `composeFetchMiddleware`（element
  `build-utils`）：P3 宿主集成缝，消费点
  `packages/router/src/vite/internal/server-runtime/app.ts:200`；是
  设计的扩展点，不是兼容层。
- `critical-assets.ts` / `minifyCriticalStyleBlocks`：文档头通道的
  关键资源管线，与 #1543 的 JS 内嵌 CSS 无关。
- `tools/lib/compatibility-date.ts`、`check-retired-api-refs.ts`、
  `pack-surface.ts` 等：门禁工具，是退役的执行者而非待退役者。
- `packages/element/__tests__/compiled-runtime/test-engine.ts`：
  测试替身，不交付。
- `packages/element/src/internal/core/html-escape.ts:256`、
  `packages/element/src/internal/core/security.ts:15` 等处注释里的"retired"：已偿
  债务的墓碑记录，指认的是删掉的东西。
- `tests/fixtures/url-pattern-list-audit`：供给链证明 fixture（#15 的
  守卫），非运行时代码。

## 复审机制

本登记簿由"平台追账评审"（[design-principles](./design-principles.md#platform-catch-up-review)；
逐版本记录见 [此前发布周期的记录](https://github.com/open-element/openelement/blob/e655a0bab6f1396f4ed1a10208794e51e592b0ce/docs/release/platform-catch-up.md)）按 release 周期驱动：每周期逐行重估"条件到即删"的到期情况与
"平台边缘"的追账进度，新 shim 入场时必须同时入表并写死条件。与
[seams.md](./seams.md) 的分工：接缝表管"谁写谁读、守卫
在哪"，本表管"为何存在、何时能删"；同一工件两边都该有一行，交叉引用
即可，不重复维护事实。

机器面：`tools/repo/check-shims.ts`（`@openelement/tools-repo#shims:check`）
在 `gate:source` 里读[盘点页](./shim-inventory.md)——汇总表每行的位置必须存在且被 Git 跟踪
（已删行相反：划线且不存在）、每个编号必须有详情小节且带非空的所有者与
退役条件、每条 `path:line` 引用必须落在文件行数内。评审结论改的是文字，
机器守住的是"登记项不会没有主人、不会没有退役条件、不会指向不存在的
路径"。
