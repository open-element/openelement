# Beta 3 规范 · DSD 与样式

本页是[锁稿](../architecture/beta3-spec.md)（Single Source of Truth）第六.3 节的
拆分规范；冲突时以锁稿 D1–D8 为准。

## 普通应用（默认 Light DOM）

默认 Light DOM，活组件为自主 Custom Element 标签（D7，弃 `<oe-c>`）。
组件样式显式 `import './counter.css'`，Vite 负责 CSS 管线；Tailwind v4
直接使用官方 `@tailwindcss/vite`，编译器零 PostCSS / 候选扫描代码。
组件从静态变为活时保持布局与原生表单语义；无 JS 原生表单提交在
Light DOM 成立，`<Form>` 为唯一公开增强 API（D5）。

独立 `defineElement` 的样式交付按根模式区分（P4 HTML-first）：

- **light root（默认）**保持作者的原生 `import './counter.css'`，由 Vite
  CSS 管线交付，不改写为 `?inline` + 运行时 `adoptedStyleSheets`。
- **shadow / closed root** 的副作用 CSS import 由编译器以 `?inline` 导入，
  并在 SSR 生成的 DSD `<template shadowrootmode="open|closed">` 前缀写入带
  `data-oe-static-styles` 标记的内联 `<style>`，保证无 JS 首屏即有样式；
  客户端水合时仅在根内没有标记样式交付节点（link 或内联 style）时采纳
  内联 `StyleSheet`，避免重复采纳。
- **混合模块**（同时导出 `defineElement` 与页面/其他导出）保留基础模块中的
  原生 CSS import，避免破坏页面样式；元素自身需要的 shadow 交付仍按上述
  根模式处理。

## 设计系统 / 微前端（显式 Shadow）

仅经唯一逃生舱 `defineElement(Component, { root: 'shadow' })` 开启（D2），按需切入
原生 Declarative Shadow DOM。候选方案（待 Checkpoint 2 三引擎原型实测
定案，D8）：宿主引入含 `@property` 注册的 token 样式 + Vite 生成的共享
样式资源 URL 预加载，DSD 内 `<link rel="stylesheet">` 外链引用且永不
内联、多组件去重；实测覆盖 SSR 首绘、冷缓存、慢网、动态挂载、子路径
部署（如 `/docs/`）与严格 CSP。定案前不得把候选方案写成已锁定实现。

公开样式协议：`::part`、CSS Custom Properties 与原生 `<slot>`。

## 表单关联与无 JS 边界

静态 DSD 0 B JS 仅保证纯展示组件。Shadow Root 内自定义输入控件
（如 `OpenInput`）依赖客户端升级与完整 `ElementInternals` 生命周期
（`setFormValue`、`required`、`reset`、`disabled`、状态恢复）；
无 JS 原生表单提交仅保证 Light DOM 成立。按钮、对话框、输入控件须分别
说明升级前限制。
