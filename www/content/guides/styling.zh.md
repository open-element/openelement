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

Light DOM 的页面和服务器组件可以直接导入 CSS，交给 Vite 处理并进入文档样式表：

```tsx
// app/components/price-note.tsx
import './price-note.css';

export default function PriceNote(props: { price: number }) {
  return <p class="price-note">单价：{props.price} 元</p>;
}
```

Shadow Root 内的样式不会自动继承文档样式表，而是通过 sidecar 的 `styles` 声明，路径相对组件模块：

```tsx
// app/components/my-counter.tsx
export const openElement = {
  root: 'shadow',
  hydrate: 'idle',
  styles: ['./my-counter.css'],
};

export default function MyCounter() {
  // ...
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

`styles` 必须是静态的 `.css` 路径数组，不能拼接字符串或使用展开运算符。服务端渲染的 shadow 组件会把对应样式随声明式 Shadow DOM 提供；仅客户端的 shadow 组件（`ssr: false` 或 `hydrate: 'only'`）在模块加载时导入并应用到自己的根。Light DOM 组件也可以声明 `styles`，此时样式会以 `@scope (<tag>)` 包裹后进入文档；页面和服务器组件里直接 `import './x.css'` 的样式则是不加 scope 的普通文档样式。

在 Router 之外使用独立 `defineElement` 模块时没有 `styles` 选项。请在模块里用副作用导入样式表（`import './counter.css'`），编译器会把该 CSS 内联并应用到元素根。`@openelement/element/css-modules` 导出是仅类型的 `*.css` 环境声明：它声明导入样式表的默认导出是 `StyleSheetLike`（浏览器里的 `CSSStyleSheet` 或 SSR 样式表 shim）。需要 TypeScript 使用这种样式表类型时，把 `@openelement/element/css-modules` 放进 tsconfig 的 `compilerOptions.types`；它不解析任何运行时模块，也不会向打包产物写入内容。

## DSD 首绘内联

在 `root: 'shadow'`（开放）上，服务端渲染默认就使用声明式 Shadow DOM，因此服务端会把组件标记和样式放进 `<template shadowrootmode="open">`；`root: 'closed'` 输出同样结构，只是 `shadowrootmode="closed"`。对 shadow 根来说 `ssr: true` 和 `dsd: true` 是冗余的；仅客户端组件写 `ssr: false`（或 `hydrate: 'only'`），需要关闭 DSD 时写 `dsd: false`。浏览器解析 HTML 时就建立 shadow 树，因此首屏在交互岛脚本加载前就能绘制。对于服务端渲染的 shadow 组件，Router 会在模板里输出带标记的外部样式链接：

```html
<template shadowrootmode="open">
  <link rel="stylesheet" href="/client/assets/my-counter-abc123.css" data-oe-static-styles />
  <div class="counter">...</div>
</template>
```

`data-oe-static-styles` 标记表示框架规范的样式交付节点。外部链接仍可能需要一次额外的样式表请求才能完成带样式的首绘。框架的接管遍历和静态兄弟节点解析同时接受带标记的 `<link>` 与内容相同的内联 `<style data-oe-static-styles>`，所以构建可以把首屏关键组件 CSS 内联进 DSD 模板，并删除文档里重复的链接：

```html
<template shadowrootmode="open">
  <style data-oe-static-styles>:host{display:inline-block}...</style>
  <div class="counter">...</div>
</template>
```

本站构建对首屏 DSD 宿主做了这样的后处理（无 JavaScript 时的交付内容见[快速开始](/zh/start/getting-started/)）。在你的应用里，只应内联首屏需要的小型组件样式；较大的样式表更适合内容哈希的外部链接和长期缓存，发布清单已经把哈希命名的 `/client/assets/*` 文件标为 immutable。严格的内容安全策略还需要在 `style-src` 中允许内联 `<style>`；外部链接则走普通样式表策略。独立 `defineElement` 的 shadow 模块没有宿主样式表 URL 解析器，因此它的 SSR 输出会直接把导入的 CSS 写成 `<style data-oe-static-styles>`。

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

在 `root: 'shadow'` 的组件上，服务端渲染与声明式 Shadow DOM 都是默认值，服务端会把内容和样式放进声明式 Shadow DOM。浏览器解析 HTML 时就能建立 shadow 树并显示首屏内容；脚本到达后，组件原地接管已有 DOM，而不是清空重建。`hydrate` 只决定脚本何时加载：`idle` 等空闲，`visible` 等进入视口，`load` 随页面加载，`media` 等媒体查询匹配，`none` 不发送客户端分块。如果写成 `ssr: false` 或 `hydrate: 'only'`，服务端不会输出组件内容，`styles` 由客户端模块导入。`dsd` 只对 shadow 根有意义，开启 SSR 时默认即为 true；Light DOM 输出就是普通 HTML。封闭 shadow root 同样会收到 DSD 标记并支持 `::part()` 样式，只是 `shadowRoot` 属性对脚本隐藏。

表单要单独看。整个 `<form>` 和原生控件都在同一个 Shadow Root 内时，声明式 shadow 里的表单在无 JavaScript 时仍可原生提交。但如果外层 Light DOM 里有 `<form>`，而控件藏在自定义元素内部，那么值不会自动进入该表单：组件需要声明 `formAssociated: true`，并在升级后通过 `ElementInternals` 实现取值。sidecar 里的 `formAssociated: true` 会让生成宿主关联表单；表单值是名为 `value` 的字符串声明属性，可选的布尔属性 `required` 和 `disabled` 会镜像校验与 fieldset 禁用状态。依赖 ElementInternals 的控件在脚本未加载时无法完成关联；若表单必须在无 JavaScript 环境下可靠提交，最稳妥的是把 `<form>` 和原生输入留在 Light DOM。补充一点：`<Form>` 增强层会扫描开放 shadow root，因此开放 shadow 组件里的表单也能得到增强，同时原生提交始终是回退路径。

## 无 JavaScript 与渐进增强

无 JavaScript 时能显示什么，取决于服务端已经输出了什么。静态页面和带 `ssr` 的 shadow 组件都有完整 HTML 与样式；文档样式表在 `<head>` 中链接，DSD 模板自带 shadow 样式，因此首屏不依赖脚本。不要用脚本给整页加 `hidden` 再等它显示，也不要把关键内容只放进客户端组件。

渐进增强可以借助选择器表达：`:host(:not(:defined))` 在元素尚未升级时生效，用来隐藏还没绑定事件的按钮或保留只读文本；`:defined` 在升级后生效；`@media (scripting: none)` 可以隐藏“正在加载”之类的提示；`@media (prefers-reduced-motion: reduce)` 应关闭非必要动效。起步模板的 `my-counter.css` 用 `:host(:not(:defined))` 在水合前隐藏按钮，同时保留服务端渲染的计数；`theme.css` 还用 `@media (scripting: none)` 与 `live-timer:defined` 让计时器的说明文字在无脚本时仍然可读。

颜色方案同样属于无脚本路径：`app/head.tsx` 中的 `color-scheme` meta 与主题 CSS 里的 `color-scheme` 声明，让原生控件、滚动条和 `light-dark()` 在首绘时就匹配系统偏好，不依赖任何脚本或已保存偏好。
