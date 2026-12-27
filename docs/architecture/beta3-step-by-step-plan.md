---
status: superseded
topic: Beta 3 architecture proposal and execution
summary: Proposed boundaries, evidence and sequence for a smaller public API and Oros adoption.
---

# Beta 3 架构提案与执行计划

> **已取代（2026-12-27）**：本提案的执行顺序与口径已被锁稿
> [beta3-spec.md](./beta3-spec.md)（Single Source of Truth，D1–D8）取代，
> 尤其 D8 检查点顺序（CP0 治理 → CP1 先绿 → CP2 原型/Oros 切片 →
> CP3 大删除）与下文 Step 顺序冲突时以锁稿为准。本文件保留为历史记录，
> 不再更新；现行所有者登记见
> [能力迁移与唯一所有者表](./beta3-capability-migration.md)。

本计划处于提案阶段。现有 Beta 2 契约和发布门禁继续有效。五份 [规范草案](../spec/01-directory-and-routing.md) 描述目标行为，实施前须用原型验证。完成原型和 Oros 切片后才冻结 API。当前没有发布授权。

## 目标

- 普通应用从路由、组件、表单入手。默认 Light DOM，显式导入 CSS，Tailwind 使用官方 Vite 插件。
- Element 负责组件、响应式和渲染。Router 负责路由、HTTP、表单、中间件和 Vite 编排。Create 负责创建项目。
- 目标发布矩阵为 Element、Router、Create。Compiler 和 Protocol 的源码可留在工作区，交付时必须证明运行和类型依赖闭合。UI 的能力逐项迁移或退役。
- Element 目标入口为根、`html`、`vite`、`package`、`jsx-runtime` 和 `jsx-dev-runtime`。Router 目标入口为根、`vite`、`client`、`http`、`middleware`。Create 保留 CLI。生成代码需要的入口也纳入发布清单，不能靠未导出的路径访问。
- Shadow DOM 由组件显式选择。DSD 展示、元素升级和表单关联分别定义行为。
- Lit 是 router 框架模式下的可选渲染器之一，与自有 Element native 渲染器并列：Lit 干轻量渲染、复用其生态，Element 干重型渲染（编译器推导、DSD、零 JS）。Lit 不是必须、不是默认开，`./lit` 与 `./lit/hydrate` 保留。
- Hono 默认在 WinterCG 内部、默认开，由 OE 封装一层，不直接暴露给用户；对外接口仍是 WinterCG `(request, next) => Promise<Response>` 形状，不暴露 Hono 类型。

## 执行顺序

### Step 0 记录能力和契约

1. 建立[能力迁移与所有者表](./beta3-capability-migration.md)，保留候选 API 快照差异检查。用新表验证所有者和消费者后，再替换旧接缝登记。现有开发入口和 ADR 引用继续有效，退役时同步更新引用。
2. 审查五份规范中的待验证项。优先核对跨模块组件身份、生产 claim、扩展协议、包闭包和 CSRF。
3. 原型记录结果和失败条件。每项结论绑定具体源码与环境。

### Step 1 验证三包发布

1. 在隔离目录构建候选包，验证 Compiler 和 Protocol 的归属。检查 JS、声明、生成代码、依赖及导出闭包。
2. 在仓库外安装 tarball，执行类型检查、Vite 构建及独立 HTTP 请求。检查无 `workspace:*` 和未发布包引用。
3. 分别记录浏览器 JS、安装依赖和公开类型中的 TypeScript 使用。保留现有发行链，直到替代链验证完成。

### Step 2 并行验证三个原型

1. 编译器按文件和导入组件契约判断活静。覆盖别名、重导出、未知调用、不可序列化属性和嵌套组件。验证独立自主元素标签。
2. 水合保留生产最小检查。验证插入节点后发现错位，清理半成品订阅，尽量保留输入、焦点、选区，并验证关闭的 Shadow Root。
3. 用 OpenInput 和按钮验证 DSD、Tailwind、资源 URL、表单关联和无 JS 行为。覆盖三引擎、冷缓存、慢网、子路径和 CSP。

### Step 3 验证 Oros 切片

通过候选公开 API 完成 Markdown/MDX、内容索引、双语静态生成、字体与 CSS、搜索组件。用真实需求修订 `OpenElementAdapter`。检查 dev、HMR、build 和 preview 的一致性。切片通过后冻结候选协议。

### Step 4 整合并验收 Beta 3

逐项替换旧实现、示例与脚手架，依据迁移表删除已覆盖的能力。更新发布名单、开发指南和生成门禁。以同一候选提交和 tarball 验证三引擎、无 JS、慢网、HMR 恢复、CSRF、最低 Node 版本及宿主矩阵。通过本地和托管验收后才进入发布流程。

共享运行时以 6 KB gzip 为目标上限，同时报告页面可达 JS、HTML 大小和 DOM 数量。静态阅读页的 0 B JS 指生产响应不要求可执行客户端脚本。快照大小供审查参考。

### Step 5 迁移 Oros

用公开 API 替换重复的文档壳、导航和安全头。保留内容集合、搜索、feed、sitemap 和字体处理。以独立安装的 Oros 候选包构建双语站点，覆盖搜索、资源路径与原有功能。

### Step 6 重建官网

按 Start、Core、Guides、Reference 组织中英文内容。首页指标读取同版本生产构建账本。代码示例从可编译示例生成或引用。错误码、Reference 和 `llms.txt` 从权威来源生成。旧词检查允许迁移文档说明历史 API。

## 失败处理

原型失败时记录复现与影响，调整对应提案后重新验证。三包、生产恢复或 Oros 扩展边界未成立时，保留现有发布与检查机制。

## 当前证据

[隔离原型与复现说明](../../tools/prototypes/beta3/README.md)记录了三包打包、组件边界、浏览器样式与恢复实验。原型使用当前 Beta 2 实现和独立实验代码。生产编译器、恢复实现及 Oros 切片仍待验证。现有发布名单和门禁保持有效。
