---
title: '用 token 换主题'
lede: '在起步项目里修改主题变量，检查浅色与深色模式下的链接、计数器和计时器。'
navLabel: '主题定制'
order: 121
section: 'Recipes'
---

## token 先行

起步项目的链接、计数器按钮和计时器共用 `--color-brand`。按钮上的文字使用 `--color-brand-ink`。这两个变量需要一起改，才能保证文字清晰。

## 覆盖表

在 `app/styles/theme.css` 末尾添加以下规则。`:root` 为文档设置变量，`:host` 在服务端渲染的计数器所加载的组件样式表中设置相同的值。纯客户端计时器从外层继承这些变量。

```css
:root,
:host {
  --color-brand: #0f766e;
  --color-brand-ink: #ffffff;
}

@media (prefers-color-scheme: dark) {
  :root,
  :host {
    --color-brand: #2dd4bf;
    --color-brand-ink: #042f2e;
  }
}
```

## 检查单

- 打开首页，确认指南链接、计数器按钮和计时器数字都使用新颜色。
- 切换系统深色模式，再次检查三处颜色。用键盘聚焦按钮，检查焦点框和文字对比度。
- 如果只有某个组件没有变化，请在开发者工具中检查宿主元素的计算样式。宿主上声明的同名变量会覆盖从文档继承的值。

## 另见

- [样式](/zh/guide/styling)介绍样式表的加载位置与继承规则。
- [Design System](/zh/architecture/design-system)介绍官网使用的语义变量。
- [术语表](/zh/guide/glossary)——Custom Element、shadow root、DSD 一处速查。
