---
title: 'MDX'
lede: 'Markdown、Markdoc 与 MDX 内容由 Oros 负责编译，Router 专注 TypeScript 路由。'
order: 50
---

## 内容来源

`@openelement/router` 只扫描 TypeScript / JavaScript 路由（`app/routes/**/*.tsx|ts|jsx|js`），不内置 Markdown 或 MDX 编译器。Markdown、Markdoc（`.mdoc`）和 MDX（`.mdx`）等内容流水线由 OpenElement 第一方文档与内容工具 [`@openelement/oros`](https://oros.openelement.org/) 负责。

需要编写文档或内容集合时，安装 Oros：

```sh
npm install --save-dev @openelement/oros
```

Oros 通过 `oros content` 将内容目录编译为结构化数据模块（包含 frontmatter、导航、Shiki 代码高亮与搜索索引），并在开发模式下通过 `@openelement/oros/vite` 导出的 `watchContent()` 监听内容文件变更并触发刷新。

## 组件

将内容编译交给 Oros 可以让 Markdown / MDX 页面直接使用完整的编写能力（GFM 表格、Shiki 高亮、Markdoc schema、MDX 组件与 frontmatter 校验），同时不把 Markdown 解析器带进 `@openelement/router`。

站点自有内容模型也保持清晰分工：内容生成器（如 `oros content`）将 Markdown、Markdoc 或 MDX 编译为受信任的 HTML 与元数据，编译后的 `.tsx` 路由通过 props 接收结果，并在页面中按需组合交互式 OpenElement island。

## 构建路径

在 `oe build` 之前运行 `oros content`（开发期在 `vite.config.ts` 中挂载 `watchContent()`）。Router 会以与其他 `.tsx` 页面完全相同的静态预渲染或请求期规则构建这些路由，纯静态页面仍保持零客户端运行时。

## 另见

- [配置](/zh/guide/configuration)——内容流水线如何归站点所有。
- [路由与数据](/zh/guide/routing-and-data)——内容路由接入的路由契约。
- [样式](/zh/guide/styling)——页面中渲染内容的样式规则。
