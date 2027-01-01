---
title: '样式与 DSD'
lede: '文档样式、Shadow Root 局部样式和声明式 Shadow DOM 各自解决什么问题，以及无 JavaScript 时的样式边界。'
---

## 文档样式与 Tailwind v4

普通页面使用文档级样式表。Router 的 Tailwind 集成使用官方 `@tailwindcss/vite` 插件，主题入口就是一个普通 CSS 文件。起步项目的 `vite.config.ts` 在 `openElement()` 中把 `app/styles/theme.css` 声明为 Tailwind 主题：

```ts
// vite.config.ts
import { openElement } from '@openelement/router/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    openElement({
      tailwind: { theme: ['app/styles/theme.css'] },
      head: {
        title: '示例站点',
        description: '一个 HTML 优先的小站点。',
        favicon: '/favicon.svg',
      },
    }),
  ],
});
```

`package.json` 的 `devDependencies` 需要 `tailwindcss` 和 `@tailwindcss/vite`。Router 负责挂载官方插件，不要在 `vite.config.ts` 里重复添加；只有不使用 Router 的独立 Vite 项目才自己写 `tailwindcss()`。Router 生成的入口会先导入 Tailwind，再导入你的主题文件，因此 `theme.css` 只放 `@theme` token 和基础样式，不需要再写 `@import "tailwindcss"`：

```css
/* app/styles/theme.css */
@theme static {
  --color-paper: light-dark(#f7f7f7, #0e0e0e);
  --color-surface: light-dark(#ffffff, #191919);
  --color-brand: light-dark(#151515, #f2f2f2);
  --font-sans: Inter, system-ui, sans-serif;
}

:root {
  --radius-l: 8px;
  --content-width: 80rem;
  color-scheme: light;
}

@media (prefers-color-scheme: dark) {
  :root {
    color-scheme: dark;
  }
}

[data-theme='dark'] {
  color-scheme: dark;
}
```

`@theme static` 让 token 始终输出为 CSS 变量，即使对应工具类暂时没被使用；`bg-paper`、`text-brand`、`rounded-(--radius-l)` 等写法都从这些变量取值。`light-dark()` 需要元素上有有效的 `color-scheme`，所以上面同时声明了 `:root` 的浅色值和暗色媒体查询。Router 的 `tailwind` 选项接受 `true`、`{ theme: [...] }` 或 `false`：省略时只有当组件包提供样式源或需要编译时才运行 Tailwind；设为 `false` 会关闭自动编译，而包需要编译时构建会失败。

不使用 Tailwind 时，设计 token 按 `app/styles/tokens.css` 约定自动进入文档 `<head>`。在 `openElement()` 里设置 `styles.tokens` 可以移动这个路径；把同一个文件放进 `tailwind.theme` 会跳过自动内联，因为 Tailwind 入口已经接管它。

## 普通 CSS、CSS 模块与 Shadow Root 样式

Light DOM 页面和静态组件可以直接导入 CSS，交给 Vite 处理并进入文档样式表：

```tsx
// app/components/price-note.tsx
import './price-note.css';

export default function PriceNote(props: { price: number }) {
  return <p class="price-note">单价：{props.price} 元</p>;
}
```

Shadow Root 不会自动继承文档样式表。Shadow DOM 通过标准 HTML 声明式 Shadow DOM 语法开启：把 `<template shadowrootmode="open">`（或 `"closed"`）作为组件根 JSX 返回，并在同一模块里用普通的副作用导入声明样式：

```tsx
// app/components/my-counter.tsx
import { signal } from '@openelement/element';
import './my-counter.css';

export default function MyCounter() {
  const count = signal(0);
  return (
    <template shadowrootmode="open">
      <button type="button" onClick={() => count.value++}>已点击 {count.value} 次</button>
    </template>
  );
}
```

```css
/* app/components/my-counter.css */
:host {
  display: inline-block;
}

:host(:not(:defined)) button {
  display: none;
}
```

编译器会把 Shadow DOM 组件的副作用 CSS 导入挂到该组件的 shadow root：服务端输出会在 DSD 模板内带上带标记的外部链接（`<link rel="stylesheet" href="..." data-oe-static-styles />`），仅客户端或新建的根则用 `CSSStyleSheet` 采用同一份样式表。它们不会污染文档 `<head>`。Light DOM 组件的副作用 CSS 导入则进入文档样式表，需要限定作用域时可以使用独立的类名、CSS 模块或原生 `@scope`。标准 DSD 属性（`shadowrootdelegatesfocus`、`shadowrootclonable`、`shadowrootserializable`）会原样透传；只有根 `<template shadowrootmode>` 会触发 Shadow DOM，不带 `shadowrootmode` 的普通 `<template>` 仍然是标准 HTML 模板。

在 Router 之外使用独立 `defineElement` 模块时（包括已发布的组件包），没有 `styles` 选项。请在模块里用副作用导入样式表（`import './counter.css'`），编译器会把该 CSS 内联并应用到元素根。`@openelement/element/css-modules` 导出是仅类型的 `*.css` 环境声明：它声明导入样式表的默认导出是 `StyleSheetLike`（浏览器里的 `CSSStyleSheet` 或 SSR 样式表 shim）。需要 TypeScript 使用这种样式表类型时，把 `@openelement/element/css-modules` 放进 tsconfig 的 `compilerOptions.types`；它不解析任何运行时模块，也不会向打包产物写入内容。

> **从 Beta 3 升级：** `export const openElement = { styles: [...] }` sidecar 数组在 Beta 4 中已废弃，仍会被接受并给出 [`OEC9051`](/zh/errors/#OEC9051) 警告，直到 Beta 5 / 1.0 RC 删除。运行 `oe migrate beta4` 可把它替换为 `import './x.css'`、原生 `<template shadowrootmode>` 根与调用点 `hydrate` 属性；详见 [Beta 3 → Beta 4 迁移指南](https://github.com/open-element/openelement/blob/main/docs/architecture/beta4-migration.md)。

## DSD 首绘内联

组件返回根 `<template shadowrootmode="open">`（或 `shadowrootmode="closed"`）时，服务端渲染默认使用声明式 Shadow DOM：服务端把组件标记和导入的样式放进 `<template shadowrootmode="open">`（或 `"closed"`）。浏览器解析 HTML 时就建立 shadow 树，因此首屏在交互岛脚本加载前就能绘制。Router 会把组件声明的样式表以带标记的外部链接输出到模板里：

```html
<template shadowrootmode="open">
  <link rel="stylesheet" href="/client/assets/my-counter-abc123.css" data-oe-static-styles />
  <div class="counter">...</div>
</template>
```

`data-oe-static-styles` 标记表示框架规范的样式交付节点。外部链接仍可能需要一次额外的样式表请求才能完成带样式的首绘。框架的接管遍历和静态兄弟节点解析同时接受带标记的 `<link>` 与内容相同的内联 `<style data-oe-static-styles>` 节点，所以构建可以把首屏关键组件 CSS 内联进 DSD 模板，并删除文档里重复的链接：

```html
<template shadowrootmode="open">
  <style data-oe-static-styles>:host{display:inline-block}...</style>
  <div class="counter">...</div>
</template>
```

本站构建保持严格的 `style-src 'self'` CSP，因此首屏 DSD 宿主会在模板内链接外置的精简组件样式表（例如 `/assets/oe-hero-island.css`），而不是内联样式（无 JavaScript 时的交付内容见[快速开始](/zh/start/getting-started/)）。在你的应用里，只应内联首屏需要的小型组件样式；较大的样式表更适合内容哈希的外部链接和长期缓存，发布清单已经把哈希命名的 `/client/assets/*` 文件标为 immutable。严格的内容安全策略还需要在 `style-src` 中允许内联 `<style>`（或提供 nonce）；外部链接则走普通样式表策略。独立 `defineElement` 的 shadow 模块没有宿主样式表 URL 解析器，因此它的 SSR 输出会直接把导入的 CSS 写成 `<style data-oe-static-styles>`。

交互岛模块何时加载由 JSX 调用点控制，而不是写在组件里：`hydrate="load"` 是默认值，`hydrate="idle"` 等浏览器空闲，`hydrate="visible"` 等元素进入视口，`hydrate="only"` 表示仅客户端渲染并跳过服务端标记。静态组件不发送任何 JavaScript，也永远不会水合。

```tsx
import MyCounter from '../components/my-counter';

export default function Page() {
  return <MyCounter hydrate="visible" />;
}
```

## `:root` 自定义属性与 `::part()`

跨 Shadow 边界最稳定的接口是 CSS 自定义属性和 `::part()`。自定义属性天然可继承，定义在 `:root` 上的 token 不需要穿透边界就能进入每个开放与封闭的 shadow 树：

```css
/* app/styles/theme.css */
:root {
  --card-padding: 1rem;
  --color-line: #d0d5dd;
  --radius-l: 8px;
}
```

```css
/* Inside a shadow-root component */
article {
  padding: var(--card-padding, 1rem);
  border: 1px solid var(--color-line, #ddd);
}
```

`part="card"` 属性把样式钩子暴露给外部。`::part()` 在**开放和封闭 Shadow Root 上都有效**；封闭 shadow root 只是向 JavaScript 隐藏 `element.shadowRoot` 与内部节点，并不阻止 CSS part 契约：

```tsx
// Inside the component
return <article part="card"><slot></slot></article>;
```

```css
/* In the document, for open and closed shadow roots */
info-card::part(card) {
  border-radius: var(--radius-l);
}
```

`part` 是公开契约，内部类名不是。需要频繁变化的尺寸或颜色，优先暴露自定义属性，而不是给组件加一堆变体属性。自定义属性与 `::part()` 在 DSD 中保持完整行为：shadow 树在 HTML 解析阶段、任何 JavaScript 运行之前就已完成样式计算。

## 使用 light-dark() 与 color-scheme 的暗色模式

把 CSS 系统配色方案与 `light-dark()` 结合使用：

1. 在 `app/head.tsx` 声明 `{ meta: { name: 'color-scheme', content: 'light dark' } }`，让原生控件和滚动条在样式加载前就知道支持明暗两种方案。
2. 在 `:root` 上设置 `color-scheme`（通常默认 `light`，在 `prefers-color-scheme: dark` 下改为 `dark`），并为手动切换增加显式覆盖，例如 `[data-theme='dark']` 与 `[data-theme='light']`。
3. 在 `@theme static` 或普通自定义属性里用 `light-dark(浅色值, 深色值)` 定义主题 token。`light-dark()` 根据元素计算后的 `color-scheme` 求值，因此同一个 token 在文档 CSS 和继承 `:root` 的 shadow root 里都能工作。

```css
:root {
  color-scheme: light;
}

@media (prefers-color-scheme: dark) {
  :root {
    color-scheme: dark;
  }
}

[data-theme='light'] {
  color-scheme: light;
}

[data-theme='dark'] {
  color-scheme: dark;
}
```

因为自定义属性会继承，切换 `data-theme` 或系统偏好时，文档组件、Element shadow 组件和 Lit shadow 组件会一起更新；首页上的两条轨道就演示了一个页头开关通过 `:root` token 同时改变两棵 shadow 树。

需要手动切换时，请保存选择并在首绘前应用，避免先闪一下错误主题。`openElement({ head: { scripts } })` 通过 `head.scripts` 接受外部脚本（只接受结构化描述，不接受内联代码）：

```ts
// vite.config.ts (excerpt)
import { openElement } from '@openelement/router/vite';

openElement({
  head: {
    scripts: [{ src: '/theme-init.js', injectsIslands: false }],
  },
});
```

把 `theme-init.js` 放进 `public/`，让它在首绘前读取已保存偏好并设置 `<html>` 的 `data-theme` / class。`injectsIslands: false` 把它标记为不会创建自定义元素的静态脚本，因此零交互岛的页面依然保持零 JavaScript。`head` 选项与脚本描述字段见 [CLI、配置与测试](/zh/guides/cli-and-config/)。

## DSD、SSR 与表单边界

组件返回根 `<template shadowrootmode="open">`（或 `"closed"`）时，服务端渲染与声明式 Shadow DOM 就是该 Shadow DOM 组件的默认值。浏览器解析 HTML 时就会建立 shadow 树并显示首屏内容；脚本到达后，组件原地接管已有 DOM，而不是清空重建。调用点 `hydrate` 只决定脚本何时加载。静态组件发送 `0 B` JavaScript；`hydrate="only"` 表示仅客户端渲染并跳过服务端标记，样式随客户端模块到达。封闭 shadow root 同样会收到 DSD 标记并支持 `::part()` 样式，只是 `shadowRoot` 属性对脚本隐藏。

表单要单独看。整个 `<form>` 和原生控件都在同一个 Shadow Root 内时，声明式 shadow 里的表单在无 JavaScript 时仍可原生提交。但如果外层 Light DOM 里有 `<form>`，而控件藏在自定义元素内部，那么值不会自动进入该表单。在组件里调用 `useFormInternals()` 会把它标记为活组件，并自动在生成的 Custom Element 类上输出 `static formAssociated = true`；它返回平台的 `ElementInternals` 实例，组件可借此调用 `internals.setFormValue(...)` 与 `internals.setValidity(...)`：

```tsx
// app/components/quantity-field.tsx
import { signal, useFormInternals } from '@openelement/element';

export default function QuantityField() {
  const internals = useFormInternals();
  const quantity = signal(1);
  return (
    <template shadowrootmode="open">
      <button
        type="button"
        onClick={() => {
          quantity.value += 1;
          internals.setFormValue(String(quantity.value));
        }}
      >
        数量：{quantity.value}
      </button>
    </template>
  );
}
```

依赖 `ElementInternals` 的控件在脚本未加载时无法完成关联；若表单必须在无 JavaScript 环境下可靠提交，最稳妥的是把 `<form>` 和原生输入留在 Light DOM。补充一点：`<Form>` 增强层会扫描开放 shadow root，因此开放 shadow 组件里的表单也能得到增强，同时原生提交始终是回退路径。组件模型、表单检查清单与诊断代码见[组件](/zh/core/components/)、[表单](/zh/guides/forms/)和[错误代码](/zh/errors/)。

## 无 JavaScript 与渐进增强

无 JavaScript 时能显示什么，取决于服务端已经输出了什么。静态页面和服务端渲染的 Shadow DOM 组件都有完整 HTML 与样式；文档样式表在 `<head>` 中链接，DSD 模板自带 shadow 样式，因此首屏不依赖脚本。不要用脚本给整页加 `hidden` 再等它显示，也不要把关键内容只放进客户端组件。

渐进增强可以借助选择器表达：`:host(:not(:defined))` 在元素尚未升级时生效，用来隐藏还没绑定事件的按钮或保留只读文本；`:defined` 在升级后生效；`@media (scripting: none)` 可以隐藏“正在加载”之类的提示；`@media (prefers-reduced-motion: reduce)` 应关闭非必要动效。起步模板的 `my-counter.css` 用 `:host(:not(:defined))` 在水合前隐藏按钮，同时保留服务端渲染的计数；`theme.css` 还用 `@media (scripting: none)` 与 `live-timer:defined` 让计时器的说明文字在无脚本时仍然可读。

颜色方案同样属于无脚本路径：`app/head.tsx` 中的 `color-scheme` meta 与主题 CSS 里的 `color-scheme` 声明，让原生控件、滚动条和 `light-dark()` 在首绘时就匹配系统偏好，不依赖任何脚本或已保存偏好。
