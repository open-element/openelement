---
title: 站点指南
lang: zh
order: 2
translationKey: guide
---

# 为双语站点添加搜索

让读者切换语言后仍能读到同一篇文档，再添加页头和搜索索引。即使 JavaScript 不可用，页面之间也应该能正常跳转。

## 配对译文

接着[第一个站点](./index.md)的示例，将 `docs/index.md` 首个标题之前的元数据替换为以下内容，并把正文改为英文。

```yaml
---
title: Counter
lang: en
order: 1
translationKey: counter
---
```

新建 `docs/zh/index.md`，翻译标题和正文。把 `lang` 改为 `zh`，保留原有的 `translationKey` 和数字 `order`。每个新主题使用独立的键。写好两篇文章后，可以用 `[重置](./reset.md)` 这样的相对路径链接同目录下的页面。

## 设置主题

把样式表放在 `public/theme.css`，运行 `npm install -D pagefind@1.5.2` 安装可选的索引工具。将 `build.mjs` 替换为以下内容，并把 `origin` 改成你自己的站点地址。

```js
import { buildSite } from '@openelement/oros/generator';

function header({ lang }) {
  return lang === 'zh' ? '计数器' : 'Counter';
}

await buildSite({
  base: '/',
  search: true,
  title: 'Counter',
  origin: 'https://docs.example.org',
  assets: 'public',
  stylesheet: '/theme.css',
  header,
});
```

Oros 会把 `public/` 中的文件复制到输出目录。请把私密文件放在其他地方。页头回调返回的 HTML 会直接写入页面。使用固定字符串，或先转义插入的数据。

## 检查构建结果

从空输出目录开始运行 `node build.mjs`，再通过 HTTP 提供 `dist` 下的文件。打开英文页，切换到中文，然后点链接返回英文页。分别检查以下场景。

- 关闭 JavaScript，阅读两种语言的页面并跳转到各节标题。
- 开启 JavaScript，搜索当前语言中的词语，打开匹配的页面。
- 如果搜索没有结果，检查 HTML 的语言声明，并核对 `dist/pagefind/pagefind-entry.json` 里的语言与页数。

如果 Router 在 Oros 完成后还会生成页面，请关闭 `search`，等所有 HTML 都写入后再调用一次 [indexSite](./reference.md)。
