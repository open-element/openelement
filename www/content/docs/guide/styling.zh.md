---
title: '样式'
lede: '服务端函数页使用文档样式。了解如何为 light DOM、Shadow DOM 和纯客户端组件选择样式表。'
order: 5
---

## shadow 边界

服务端函数页把传给 `definePage` 的函数渲染成文档中的 HTML。它没有额外的宿主元素，因此文档样式和工具类可以直接生效。

如果用自定义元素作为页面根，服务端会把内容放在声明式 Shadow DOM 模板中。以 `root: 'shadow'` 为例，浏览器解析 `<template shadowrootmode="open">` 时就会创建 shadow root。组件自己的样式链接也在模板里。

嵌套组件可在配置中声明 `root: 'shadow'`、`'closed'` 或 `'light'`。默认使用 light DOM。

## 什么能穿过边界

CSS 自定义属性会穿透 shadow 边界继承：在 `:root` 上定义的 `--text-primary`、`--brand` 等在页面内均可读取。`:host` 从内部为页面元素本身设样式；`::slotted()` 为投影进 slot 的 light DOM 子节点设样式。可继承的文本属性（`color`、`font-family`、`line-height`）同样能穿过。

light DOM 组件的样式表使用原生 `@scope (<tag>)` 限定范围。构建会将 `:host` 转为 `:scope`，`:host(<sel>)` 转为 `:scope:is(<sel>)`，`::slotted(<sel>)` 转为 `slot > :is(<sel>)`。

## 什么不能

文档样式表里的类、ID 和标签选择器无法匹配 shadow root 内的元素。即使同名 Tailwind 工具类已在页面生效，组件内部也需要自己的样式表。

## 受支持的样式路径

在组件配置中写一次 `styles: ['./name.css']`，路径相对于当前模块。样式表如何加载取决于组件的渲染方式。

- **服务端渲染的 shadow 组件**通过 DSD 模板里的 `<link rel="stylesheet" data-oe-static-styles>` 加载样式。浏览器接管时不会再添加同一份样式表。
- **light root** 组件的样式表投递到文档，并包在其标签的 `@scope` 里（见上）。
- **服务端函数页**的样式表直接作用于文档。
- **纯客户端 shadow 组件**（例如起步项目的 `hydrate: 'only'` 计时器）没有服务端模板。浏览器创建 shadow root 后，组件通过 `adoptedStyleSheets` 应用样式。

Tailwind 或 UnoCSS 会为 light DOM 生成文档样式，为 shadow 组件生成独立的工具类样式。若构建提示包内样式无法作为资源输出，请给该包添加客户端入口。编译模板不接受原始 `<style>` 标签。

### 文档级样式表（不会生效）

```css
/* app/styles.css — linked in the document head */
.card { border: 1px solid silver; }  /* never matches shadow content */
```

### 组件 `.css` 文件（生效）

```css
/* app/components/example-page.css — the sheet is a file, not a JS string */
:host { display: block; }
.card {
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 1rem;
  color: var(--text-primary);
}
```

```tsx
// app/components/example-page.tsx — compiled by the open:compiled-element transform
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'example-page',
  // The boundary is the whole point of this sheet: a document-level `.card`
  // rule cannot reach in, and this file's `.card` rule cannot leak out.
  root: 'shadow',
  // A specifier resolved against THIS module: the build emits it as a
  // content-addressed asset and declares it inside the DSD template, so no CSS
  // text is ever embedded in the component's JavaScript chunk.
  styles: ['./example-page.css'],
});

export default function ExamplePage() {
  return <section class='card'>Themed through custom properties.</section>;
}
```

`styles` 只接受相对的 `.css` 说明符：裸包说明符、URL 或绝对路径、非 `.css` 条目都会以 `OE_ISLAND_DESCRIPTOR_SHAPE` 失败；服务端渲染的 shadow 组件若没有编译 DSD 宿主生产者可在其中声明样式表，会以 `OE_ISLAND_STYLE_SHADOW_UNWIRED` 失败；生成通道不编译的模块会以 `OE_ISLAND_STYLE_LANE_UNSUPPORTED` 失败，而不是被静默地留在无样式状态。

## 自定义属性实战

starter 在 `:root` 上定义了一层设计令牌（颜色、字体、间距），正是为了让页面可以完全通过自定义属性来主题化。优先用令牌做主题；组件自身的布局与排版再交给组件的 `.css` 样式表。

## 另见

- [设计体系](/zh/architecture/design-system)——这些令牌与语义角色如何组织。
- [核心概念](/zh/guide/core-concepts)——这里引用的根形态与 sidecar 的 `properties` 表。
- [Islands 与 SSR](/zh/guide/islands-and-ssr)——组件什么时候才需要 shadow root。
