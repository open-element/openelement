---
title: 页面与导航
lang: zh
order: 2
translationKey: guide
---

# 在侧栏加一页文档

每个文档文件都会生成一个页面。接下来我们给[示例站点](./start.md)加一页「重置」，把它放在侧栏末尾，再从首页直接链接到其中一节。

## 新建页面

把以下内容保存为 `docs/zh/reset.md`。模板已经有三页，设置 `order: 4` 就能把它排在第四位。

```md
---
title: 重置
lang: zh
order: 4
translationKey: reset
---

# 重置计数器

## 从零开始

调用 `count(0)`，新一轮计数从 1 开始。
```

文件路径决定页面地址。站点部署在根目录时，`docs/zh/reset.md` 对应 `/zh/reset.html`。只改侧栏标题，原来的链接仍然有效。

## 链接到小节

在 `docs/zh/index.md` 里加上一句话。

```md
想重新计数？试试[从零开始](./reset.md#从零开始)。
```

写链接时使用源文件名，Oros 会把它转换成目标页面的地址。如果构建提示找不到小节，先检查标题是否改过。你也可以在目标页面复制小节链接，核对其中的锚点。

## 配对英文译文

把下面的内容保存为 `docs/reset.md`。两个文件共用同一个 `translationKey`，读者切换语言时就能留在当前主题。

```md
---
title: Reset
lang: en
order: 4
translationKey: reset
---

# Reset the counter

## Start at zero

Call `count(0)` to begin a new sequence at 1.
```

打开「重置」，切换到英文，你会看到 **Reset**。再切回中文，侧栏也会随之更新。添加其他主题时，记得为每个主题取一个新键名。

## 从侧栏切换页面

打开首页，依次点击「重置」和浏览器的后退按钮。在支持 Navigation API 和 URLPattern 的浏览器里，OpenElement Router 会保留侧栏，只更新同一语言下的文章、目录和页面信息。切换语言时会重新加载整页。

复制「重置」的地址，在新标签页里打开。即使关闭 JavaScript，你仍能读到完整的文章。Doc Kit Core 在构建时读取文档信息，OpenElement 用 TSX 组件渲染页面，每篇文档都有自己的 HTML 文件。

## 选择文件格式

- 用 `.md` 写标题、链接、列表和代码示例。展示 HTML 时，把它放在代码块里。
- 用 `.mdoc` 写 Markdoc 标签，在配置里指定标签对应的 HTML 元素。
- 用 `.mdx` 写 JavaScript 表达式或导入组件。构建过程会执行代码，只在信任作者和所有导入模块时启用。

接着可以试试 [MDX 和 Markdoc 示例](./reference.md#mdx-and-markdoc)，或[配置搜索和主题](./customize.md)。
