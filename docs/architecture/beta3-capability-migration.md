---
status: proposed
topic: Beta 3 capability ownership proposal
summary: Proposed capability disposition and ownership for the Beta 3 candidate.
---

# Beta 3 能力迁移与唯一所有者

本表服务于 [Beta 3 提案](./beta3-step-by-step-plan.md)。所有处置均待候选验证。现有公开入口以源码包导出和发布快照为准。删除前逐项核对真实消费者和生成产物。

| 现有能力 | 目标所有者与处置 | 验证消费者 |
| --- | --- | --- |
| 信号、生命周期、Context | Element 保留，统一组件内和命令式挂接的名称 | 组件与原生元素 |
| JSX 编译、DOM claim、SSR | Compiler 源码保留，候选发布由 Element 携带 | 独立组件包、Router 页面 |
| 共享类型、URL 与 HTML 安全规则 | Protocol 源码私有化，规则维持唯一实现，类型随公开声明交付 | 编译器、运行时、Router |
| `element/html` 与文档资源 | Element 保留 HTML 工具，Router 负责应用文档编排 | Oros、独立 SSR |
| `element/authoring`、`lifecycle`、`build-utils` | 逐项迁入根入口或私有实现，核对编译器导入身份与工具消费者 | 组件编译、仓库工具 |
| 生成的 shell 与 leaf runtime | Element 保留单一实现，明确生成代码可解析的入口 | 打包后客户端升级 |
| 文件路由、布局、错误页、loader/action | Router 保留并调整扁平导出，明确匹配和静态路径规则 | Starter、Oros |
| HTTP 路由与导航 | Router 的 `http`、`client` 承担独立入口，验证不加载浏览器或构建工具 | 独立 HTTP、客户端路由 |
| Hono（WinterCG 内部） | Router 保留：Hono 默认在 WinterCG 内部、默认开，由 OE 封装一层，对外只暴露 `(request, next) => Promise<Response>` 形状，不暴露 Hono 类型 | 生成的服务端入口、宿主与部署消费者 |
| Lit SSR 与水合 | Router 保留为可选渲染器：`./lit`、`./lit/hydrate` 与自有 Element native 渲染器并列，Lit 干轻量渲染并复用其生态，Element 干重型渲染（编译器推导、DSD、零 JS）；Lit 不是必须、不是默认开 | 第三方组件、Lit 生态消费者 |
| CSRF、CSP、响应头和中间件 | Router 统一安全策略，显式定义浏览器凭据和豁免边界 | 表单、API、Oros |
| 样式构建与 Tailwind 扫描 | Vite 与官方插件处理 CSS，退役框架扫描器前核对资源归属 | DSD、子路径部署 |
| `@openelement/ui` | 拟停止发布，必要组件迁入设计系统示例 | OpenInput、OpenDialog、OpenButton |
| Create 与旧示例 | Create 保留 CLI，Starter 替代旧示例前保留覆盖映射 | 隔离安装的 Starter |
| Oros 内容与站点 | Oros 保留内容处理、搜索、feed、sitemap；Router 提供待验证扩展协议 | 双语内容切片与站点 |

候选差异门禁记录每个公开符号的增删和替代路径。新所有者表覆盖消费者检查后再停更旧接缝表。旧 ADR 标记 superseded 时更新引用。开发指南与生成脚本须与门禁切换同步。
