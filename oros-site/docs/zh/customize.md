---
title: 搜索与主题
lang: zh
order: 3
translationKey: customize
---

# 配置搜索与主题

[添加页面](./guide.md)后，试着搜索「重置」。模板默认开启搜索。已有站点可以在 `oros.config.mjs` 的默认导出里加上 `search: true`。

```js
export default {
  title: 'Counter',
  search: true,
};
```

改完配置后重启开发服务器。要体验生产环境的搜索，先运行 `npx oros build`，再运行 `npx oros preview`。

## 检查搜索索引

在 macOS 上按 ⌘K，其他系统按 Ctrl+K，或点击搜索按钮，输入当前语言的短语，选择结果就能跳到对应小节。

Oros 用 Pagefind 在本地生成索引。上线时，记得把整个 `pagefind/` 目录和 HTML 一起上传。搜不到某一页时，先看文档的 `lang` 字段，再打开输出目录里的 `pagefind/pagefind-entry.json`，检查各语言的页数。关闭 JavaScript 后，读者仍能通过侧栏和链接浏览文档。

如果你的路由器还会生成其他页面，先关闭 Oros 的搜索选项。等全部页面写入后，再调用一次 [indexSite](./reference.md#indexsite)。

## 设置独立首页

在 `docs/index.md` 顶部的两行 `---` 之间加上 `layout: home`。首页会隐藏侧栏、页内目录和前后翻页链接。在正文中写 `[阅读指南](./guide.md)`，让读者能进入教程。多语言站点可以在每种语言的 `index.md` 中分别设置。

## 使用默认主题并自定义

Oros 内置基于 Tailwind CSS v4 与 Basecoat Nova 的文档主题。构建时会用 Vite 和 Tailwind CSS 将它编译为 `dist/oros-theme.css`，在每个页面中链接，并输出 `<meta name="color-scheme" content="light dark">`。模板不需要主题文件。

要调整颜色、字体或间距，在 `oros.config.mjs` 旁新建 `theme.css`，在配置里声明 `theme: './theme.css'`，并先引入默认主题再覆盖 token：

```css
@import "@openelement/oros/theme.css";

:root {
  --radius: 0.5rem;
  --primary: light-dark(#404fe2, #a8b2ff);
}
```

颜色覆盖请使用 `light-dark()`（或 `var(--key)` 这类主题 token），保证浅色与深色下都有足够对比度；只写裸十六进制值会把浅色颜色固定在深色模式里。

主题入口就是普通的 CSS：引入 `@openelement/oros/theme.css` 可以扩展内置外壳与正文样式；也可以直接引入 Tailwind 与 Basecoat（`basecoat-css/base/base.css` 及实际用到的组件模块）来替换它们，并为页面外壳的类名（`oros-layout`、`oros-pages`、`oros-outline`、`sample` 等）编写样式。默认主题已包含 `@openelement/oros/highlight.css`；不引入默认主题的独立主题需要自行引入它，以获得 Shiki 代码高亮 token。其他 import 的包需要先安装到项目中。

在配置中指定主题文件，设置站点名，并让页头函数返回 HTML。

```js
export default {
  title: 'Counter',
  search: true,
  theme: './theme.css',
  header: ({ lang }) => lang === 'zh' ? '计数器' : 'Counter',
};
```

修改配置后需要重启开发服务器。修改 `theme.css` 并保存，就能看到编译后的样式变化。已有可直接加载的样式表时，用 `stylesheet` 指定它的 URL；同时设置 `theme: false` 可省略内置主题及其默认的 `color-scheme` meta。只设置 `theme: false` 会输出无样式的语义化 HTML。页头函数返回 HTML，插入外部数据前请先转义。

想看本站如何加载本地字体、自定义页头、覆盖 Basecoat Nova token、字体预加载、用 `decorateHtml` 给生成标记加 Basecoat 类、用 `headScripts` 做首绘偏好、用 `search: 'lazy'` 按需加载搜索，可以打开[本站配置](https://github.com/open-element/openelement/blob/main/oros-site/oros.config.js)。接下来就可以[部署站点](./deploy.md)了。
