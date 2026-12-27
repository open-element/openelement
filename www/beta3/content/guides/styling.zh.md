---
title: '样式与 DSD'
---

## 样式

通过 Vite 导入 CSS。使用 Tailwind v4 时，在 Vite 配置中加入官方 `@tailwindcss/vite` 插件。Light DOM 组件使用文档样式。

## Shadow Root

在 `defineElement` 中设置 `shadow: true` 选择开放的 Shadow Root。 `styles` 接受已解析的样式资源引用。使用 CSS 自定义属性和 `::part` 提供稳定的样式接口。

声明式 Shadow DOM 可在 JavaScript 运行前展示服务端内容。依赖 ElementInternals 的 Shadow 表单控件需要升级后才能关联表单。原生 Light DOM 输入在无 JavaScript 时仍可提交。
