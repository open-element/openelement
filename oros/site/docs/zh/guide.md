---
title: 站点指南
lang: zh
order: 2
translationKey: guide
---

# 为双语站点添加搜索

让读者切换语言后仍能读到同一篇文档，再添加页头和搜索索引。即使 JavaScript 不可用，页面之间也应该能正常跳转。

## 从示例开始

如果新项目还没有 `docs` 目录，安装 Oros 后运行 `npx oros init`。它会生成中英文页面、API 示例和一份 `oros.config.mjs`，保留已有文件。

运行 `npx oros dev` 后编辑 Markdown。如果链接有误，修正后再次保存，构建成功后页面会自动刷新。把配置中的 `base` 设为部署目录，例如 `/library/`。修改配置后重启开发服务器。

```sh
npx oros build
npx oros preview
```

预览使用最近一次构建的产物。按 Ctrl+C 停止。下面介绍如何在已有项目中配置双语文档。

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

把样式表放在 `public/theme.css`，在库的根目录新建 `build.mjs`。将示例中的 `origin` 改成自己的站点地址。Oros 已包含搜索索引工具。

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

## 本地安装包

在已安装依赖的 openElement 仓库根目录运行以下命令。

```sh
node oros/stage.mjs .
```

把仓库根目录生成的 `openelement-oros-0.1.0.tgz` 复制到你的库目录。回到库目录后，按[快速开始](./index.md#安装构建工具)或[手册](./manual.md#生成记录)中的命令安装。
