---
title: 搜索与主题
lang: zh
order: 3
translationKey: customize
---

# 让读者找到刚写的页面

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

## 加载自己的样式表

新建 `public/theme.css`。先试试改变正文链接下划线的间距和粗细。

```css
main a {
  text-underline-offset: 0.2em;
  text-decoration-thickness: 2px;
}
```

在配置里指定资源目录和样式表。下面的例子把网站部署在域名根目录，并按页面语言显示站点名。

```js
export default {
  title: 'Counter',
  search: true,
  assets: 'public',
  stylesheet: '/theme.css',
  header: ({ lang }) => lang === 'zh' ? '计数器' : 'Counter',
};
```

Oros 会把 `public/` 下的全部文件复制到输出目录，只放可以公开的资源。页头函数直接返回 HTML，插入外部数据前请先转义。

想看本站如何加载字体和自定义页头，可以打开[本站构建脚本](https://github.com/open-element/openelement/blob/main/oros/site/build.js)。接下来就可以[部署站点](./deploy.md)了。
