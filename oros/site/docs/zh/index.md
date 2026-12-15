---
title: 快速开始
lang: zh
order: 1
translationKey: index
---

# 用 Oros 构建第一个文档站

把 Markdown 构建成 HTML。检查第一个页面后，再[添加搜索](./guide.md)。

## 新建文档站

Alpha20 脚手架与 Oros 0.1.0 均发布到 npm 后，可用以下命令创建项目。

```sh
npm create @openelement@latest my-docs -- --template oros
cd my-docs
npm run dev
```

编辑 `docs/index.md` 并保存，浏览器会自动刷新。运行 `npm run build` 和 `npm run preview` 检查静态站点。

## 安装构建工具

在你的库目录中使用 Node.js 24.2 或更高版本，准备好 `package.json` 和空的 `dist` 目录。

Oros 0.1.0 发布到 npm 后，在项目中安装一个开发依赖即可。

```sh
npm install -D @openelement/oros
```

试用未发布版本时，改用[本地安装包](./guide.md#本地安装包)。将它复制到项目目录后运行以下命令。

```sh
npm install -D ./{{OROS_ARCHIVE}}
```

只需安装 Oros。它会用 Doc Kit Core 读取 Markdown，用 openElement 生成 HTML。只想随库发布文档？可以单独生成[离线手册](./manual.md)。

## 写一个页面

新建 `docs/index.md`。为每页写一个标题，使用相对路径链接到其他 Markdown 文件。构建时 Oros 会检查这些链接与标题锚点。

```md
---
lang: zh
---

# 计数器

调用 `count(2)` 得到 `3`。

## 重置

再次传入起始值即可重新计数。
```

请把 HTML 示例放在围栏代码块中。组件用法见 [MDX 与 Markdoc](./reference.md#mdx-与-markdoc)。

## 构建并检查

在库的根目录运行以下命令。

```sh
npx oros build
```

确认输出包含 `/index.html`。打开 `dist/index.html` 阅读页面，在大纲里找到**重置**。查看 `dist/articles.json`，核对标题、语言与章节 ID。

接着用静态 HTTP 服务器把 `dist` 挂载到根路径，禁用 JavaScript 后测试导航。下一步可以[添加搜索和第二种语言](./guide.md)，或查阅[公开 API](./reference.md)。
