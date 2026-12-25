---
title: '样式'
lede: '服务端函数页使用文档样式。了解如何为 light DOM、Shadow DOM 和纯客户端组件选择样式表。'
order: 5
---

## shadow 边界

服务端函数页把传给 `definePage` 的函数渲染成文档中的 HTML。它没有额外的宿主元素，因此文档样式和工具类可以直接生效。

如果页面中的组件声明了 `root: 'shadow'`，服务端会把组件内容放进声明式 Shadow DOM（DSD）模板。浏览器解析 `<template shadowrootmode="open">` 时就会创建 shadow root，并加载模板链接的样式表。

嵌套组件可在配置中声明 `root: 'shadow'`、`'closed'` 或 `'light'`。默认使用 light DOM。

## 什么能穿过边界

组件可以继承文档中的 CSS 自定义属性，例如起步项目的 `--color-brand` 和 `--color-ink`。组件在宿主上重新定义同名变量时，内部使用本地值。`color`、`font-family`、`line-height` 等文本属性也能继承。组件样式表可用 `:host` 选择宿主，用 `::slotted()` 选择分配给插槽的子元素。

light DOM 组件的样式表使用原生 `@scope (<tag>)` 限定范围。构建会将 `:host` 转为 `:scope`，`:host(<sel>)` 转为 `:scope:is(<sel>)`，`::slotted(<sel>)` 转为 `slot > :is(<sel>)`。

## 什么不能

文档样式表里的类、ID 和标签选择器无法匹配 shadow root 内的元素。即使同名 Tailwind 工具类已在页面生效，组件内部也需要自己的样式表。

## 受支持的样式路径

在组件配置中写一次 `styles: ['./name.css']`，路径相对于当前模块。样式表如何加载取决于组件的渲染方式。

- **服务端渲染的 shadow 组件**通过 DSD 模板里的 `<link rel="stylesheet" data-oe-static-styles>` 加载样式。浏览器接管时不会再添加同一份样式表。
- **light root** 组件的样式表投递到文档，并包在其标签的 `@scope` 里（见上）。
- **服务端函数页**的样式表直接作用于文档。
- **纯客户端 shadow 组件**没有服务端模板。例如起步项目的 `live-timer` 在 `styles` 里声明 `./live-timer.css`，挂载后通过 `adoptedStyleSheets` 使用该样式表。

启用 Tailwind 后，页面在文档中加载工具类，服务端渲染的 shadow 组件通过 DSD 模板加载共享组件样式表。组件样式表在构建时会自动压缩并剥离 Shadow DOM 忽略的 `@font-face` 块（文档样式表仍保留它们）。纯客户端的 shadow root 不会自动加载这张表，请把内部布局和排版写在组件自己的 CSS 文件中。编译模板不接受原始 `<style>` 标签。

### 文档级样式表（不会生效）

```css
/* app/styles.css — linked in the document head */
.card { border: 1px solid silver; }  /* never matches shadow content */
```

### 组件 `.css` 文件（生效）

```css
/* app/components/example-page.css */
:host { display: block; }
.card {
  border: 1px solid var(--color-line, silver);
  border-radius: 8px;
  padding: 1rem;
  color: var(--color-ink, inherit);
}
```

```tsx
// app/components/example-page.tsx
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'example-page',
  root: 'shadow',
  ssr: true,
  hydrate: 'none',
  styles: ['./example-page.css'],
});

export default function ExamplePage() {
  return <section class='card'>Themed through custom properties.</section>;
}
```

在路由模块顶部加入 `import '../components/example-page.tsx'`，然后在页面函数中加入 `<example-page></example-page>`。检查页面源代码，确认模板内含有样式链接。

`styles` 只接受相对的 `.css` 文件路径。路径格式错误时会报告 `OE_ISLAND_DESCRIPTOR_SHAPE`。服务端无法为声明的 shadow 样式生成 DSD 宿主时会报告 `OE_ISLAND_STYLE_SHADOW_UNWIRED`。如果模块无法编译为支持样式声明的元素，则报告 `OE_ISLAND_STYLE_LANE_UNSUPPORTED`。

## 自定义属性实战

在起步项目的 `app/styles/theme.css` 中修改 `--color-brand`，观察页面、按钮和计时器。请同时检查浅色与深色模式，具体步骤见[主题定制](/zh/guide/recipe-theming)。

## 另见

- [设计体系](/zh/architecture/design-system)——这些令牌与语义角色如何组织。
- [核心概念](/zh/guide/core-concepts)——这里引用的根形态与 sidecar 的 `properties` 表。
- [Islands 与 SSR](/zh/guide/islands-and-ssr)——组件什么时候才需要 shadow root。
