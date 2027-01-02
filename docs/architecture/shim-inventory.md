---
status: active
topic: Shim inventory
summary: Active Clean-Slate platform adapters and temporary shims with their owners, source locations, removal conditions and dispositions.
---

# 平台适配与临时实现（P5）

按[设计原则](./design-principles.md)逐个发布周期复查。新增适配时在同一变更登记，达到退役条件即删除实现和对应行。保留编号供[接缝表](./seams.md)引用。标准 JSX 入口、宿主扩展点、测试替身和检查工具本身不构成平台适配。

处置限于“现在删”“条件到即删”“保留为平台边缘”。位置列列出仓库相对路径。具体函数或类型写在职责列，便于按名称查找。运行 `node tools/repo/check-seams.ts` 核验。

| # | 职责与原因 | 位置 | 所有者 | 退役条件 | 处置 |
| --- | --- | --- | --- | --- | --- |
| 1 | `URLPattern` 回退实现用于在没有原生构造器的 Node 或宿主环境中匹配路由模式。 | `packages/router/src/http.ts`、`packages/router/src/runtime/server.ts` | Router 路由核 | 所有受支持运行时原生提供 URLPattern 且测试覆盖一致。 | 保留为平台边缘 |
| 2 | 在 Node `http` 请求/响应与 WinterCG `Request`/`Response` 之间桥接并做真实路径包含校验。 | `packages/router/src/cli/static-serve.ts` | Router 本地服务 | Node 原生提供 Fetch 处理器服务器并移除本地 Node 服务目标。 | 保留为平台边缘 |
| 3 | 显式 HTTP 入口在 Node `http` 与 Vite 中间件之间转换请求和响应。 | `packages/router/src/vite/http.ts` | Router HTTP 构建 | 本地开发或构建不再需要 Node `http` 适配层。 | 保留为平台边缘 |
| 4 | 服务端渲染用无副作用桩替代浏览器信号、生命周期和表单原语，避免 SSR 执行客户端副作用。 | `packages/compiler/src/codegen-ssr.ts` | Compiler SSR 代码生成 | SSR 运行时原生提供同等客户端原语抽象且不引入浏览器副作用。 | 保留为平台边缘 |
| 5 | 声明式 Shadow DOM 标记样式链接跳过与重复注入保护，适配不支持或部分支持 DSD 的宿主环境。 | `packages/element/src/runtime/dom.ts`、`packages/element/src/runtime/host.ts` | Element 运行时 | 所有受支持浏览器原生覆盖 DSD 初始化与样式链接生命周期。 | 保留为平台边缘 |
