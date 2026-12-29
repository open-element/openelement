---
title: '样式与 DSD'
lede: '文档样式、Shadow Root 局部样式和声明式 Shadow DOM 各自解决什么问题，以及无 JavaScript 时的样式边界。'
---

## 文档样式与 Tailwind v4

普通页面使用文档级样式表。Router 的 Tailwind 集成使用官方 `@tailwindcss/vite` 插件，主题入口就是一个普通 CSS 文件。起步项目的 `openelement.config.ts` 已把 `app/styles/theme.css` 声明为 Tailwind 主题：

```ts
// openelement.config.ts
import type { OpenElementUserConfig } from '@openelement/router';
export default {
  tailwind: { theme: ['app/styles/theme.css'] },
} satisfies OpenElementUserConfig;
```

`package.json` 的 `devDependencies` 需要 `tailwindcss` 和 `@tailwindcss/vite`。Router 负责挂载官方插件，不要在 `vite.config.ts` 里重复添加；只有独立 Vite 项目（例如只用 Element）才自己写 `plugins: [tailwindcss()]`。Router 生成的入口会先导入 Tailwind，再导入你的主题文件，因此 `theme.css` 只放 `@theme` token 和基础样式，不需要再写 `@import "tailwindcss"`：

```css
/* app/styles/theme.css */
@theme static {
  --color-paper: light-dark(#f7f7f7, #0e0e0e);
  --color-brand: light-dark(#151515, #f2f2f2);
}

:root {
  --radius-l: 8px;
  color-scheme: light;
}

@media (prefers-color-scheme: dark) {
  :root { color-scheme: dark; }
}

[data-theme="dark"] {
  color-scheme: dark;
}
```

`@theme static` 让 token 始终输出为 CSS 变量，即使对应工具类暂时没被使用；`bg-paper`、`text-brand`、`rounded-(--radius-l)` 等写法都从这些变量取值。`light-dark()` 需要元素上有有效的 `color-scheme`，所以上面同时声明了 `:root` 的浅色值和暗色媒体查询。

## 普通 CSS 与 Shadow Root 样式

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
  root: 'shadow', hydrate: 'idle', ssr: true, dsd: true,
  styles: ['./my-counter.css'],
};

export default function MyCounter() {
  // ...
}
```

```css
/* app/components/my-counter.css */
:host { display: inline-block; }
:host(:not(:defined)) button { display: none; }
```

`styles` 必须是静态的 `.css` 路径数组，不能拼接字符串或使用展开运算符。服务端渲染的 shadow 组件会把对应样式随声明式 Shadow DOM 提供；仅客户端的 shadow 组件（`ssr: false` 或 `hydrate: 'only'`）在模块加载时导入并应用到自己的根。Light DOM 组件也可以声明 `styles`，此时样式会以 `@scope (<tag>)` 包裹后进入文档；页面和服务器组件里直接 `import './x.css'` 的样式则是不加 scope 的普通文档样式。

## CSS 变量与 ::part

跨 Shadow 边界最稳定的接口是 CSS 自定义属性和 `::part()`。自定义属性天然可继承，组件内部用 `var(--card-padding, 1rem)` 读取；在开放 Shadow Root 的模板里写 `<article part="card">`，外部就能选中它：

```css
/* 组件内部 */
article { padding: var(--card-padding, 1rem); }
/* 外部文档，只对 root: 'shadow' 生效 */
info-card::part(card) { border-radius: var(--radius-l); }
```

`part` 是公开契约，内部类名不是；`closed` 根无法从外部通过 `::part()` 设置样式。需要频繁变化的尺寸或颜色，优先暴露自定义属性，而不是给组件加一堆变体属性。

## DSD、SSR 与表单边界

在 `root: 'shadow'` 的组件上同时声明 `ssr: true` 和 `dsd: true`，服务端会把内容和样式放进声明式 Shadow DOM。浏览器解析 HTML 时就能建立 shadow 树并显示首屏内容；脚本到达后，组件原地接管已有 DOM，而不是清空重建。`hydrate` 只决定脚本何时加载：`idle` 等空闲，`visible` 等进入视口，`load` 随页面加载，`media` 等媒体查询匹配。

如果写成 `ssr: false` 或 `hydrate: 'only'`，服务端不会输出组件内容，页面在脚本运行前是空的；这时 `styles` 由客户端模块导入。`dsd` 只对 shadow 根有意义，Light DOM 输出就是普通 HTML。

表单要单独看。整个 `<form>` 和原生控件都在同一个 Shadow Root 内时，声明式 shadow 里的表单在无 JavaScript 时仍可原生提交，仓库的 quote 示例就是这种结构。但如果外层 Light DOM 里有 `<form>`，而控件藏在自定义元素内部，那么值不会自动进入该表单：组件需要声明 `formAssociated: true`，并在升级后通过 ElementInternals 实现取值。依赖 ElementInternals 的控件在脚本未加载时无法完成关联；若表单必须在无 JavaScript 环境下可靠提交，最稳妥的是把 `<form>` 和原生输入留在 Light DOM。

## 无 JavaScript 与颜色方案

无 JavaScript 时能显示什么，取决于服务端已经输出了什么。静态页面和带 `ssr` 的 shadow 组件都有完整 HTML 与样式；文档样式表在 `<head>` 中链接，DSD 模板自带 shadow 样式，因此首屏不依赖脚本。不要用脚本给整页加 `hidden` 再等它显示，也不要把关键内容只放进客户端组件。

渐进增强可以借助选择器表达：`:host(:not(:defined))` 在元素尚未升级时生效，用来隐藏还没绑定事件的按钮或保留只读文本；`:defined` 在升级后生效；`@media (scripting: none)` 可以隐藏“正在加载脚本”之类的提示。起步模板的 `my-counter.css` 使用了 `:host(:not(:defined))`，`timer-note` 规则位于 `app/styles/theme.css`，对应的 `<noscript>` 回退在 `app/routes/index.tsx`；禁用脚本后读者仍能看到计数初始值和可理解的说明。

颜色方案同样属于无脚本路径：`app/head.tsx` 中的 `<meta name="color-scheme" content="light dark">`，以及主题 CSS 里的 `color-scheme`，让原生控件、滚动条和 `light-dark()` 在首绘时就匹配系统偏好。需要用户手动切换时，用 `data-theme` 之类的属性覆盖 `color-scheme`，再把选择保存在本地存储中；首绘前读取偏好的小脚本应通过 `openelement.config.ts` 的 `head.scripts` 或站点自己的 `<head>` 模板加载，避免页面先闪一下错误主题。
