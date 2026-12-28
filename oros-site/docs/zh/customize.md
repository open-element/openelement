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

## 使用自定义主题

Oros 不再内置默认 CSS。在 `oros.config.mjs` 旁新建 `theme.css`，并在配置里声明它。Oros 会用 Vite 和 Tailwind CSS 编译这个入口，生成 `dist/oros-theme.css`，并在每个页面中链接它。不设置 `theme` 时输出的是没有样式的语义化 HTML；已有可直接加载的样式表时，用 `stylesheet` 指定它的 URL。

主题入口就是普通的 CSS：可以引入 Tailwind 与 Basecoat（本站使用 `basecoat-css/nova`），设置语义 token，或为页面外壳的类名（`oros-layout`、`oros-pages`、`oros-outline`、`sample` 等）编写样式。代码里 import 的包需要先安装到项目中。

```css
@import "tailwindcss";
@import "basecoat-css/nova";

:root {
  --radius: 0.5rem;
  --primary: #404fe2;
}
```

在配置中指定主题文件，设置站点名，并让页头函数返回 HTML。

```js
export default {
  title: 'Counter',
  search: true,
  theme: './theme.css',
  header: ({ lang }) => lang === 'zh' ? '计数器' : 'Counter',
};
```

修改配置后需要重启开发服务器。修改 `theme.css` 并保存，就能看到编译后的样式变化。已有可直接加载的样式表时，用 `stylesheet` 指定它的 URL。页头函数返回 HTML，插入外部数据前请先转义。

想看本站如何加载本地字体、自定义页头、Basecoat Nova token、字体预加载、用 `decorateHtml` 给生成标记加 Basecoat 类、用 `headScripts` 做首绘偏好、用 `search: 'lazy'` 按需加载搜索，可以打开[本站配置](https://github.com/open-element/openelement/blob/main/oros-site/oros.config.js)。接下来就可以[部署站点](./deploy.md)了。
