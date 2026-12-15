---
title: 快速开始
lang: zh
order: 1
translationKey: index
---

# 用 Oros 构建第一个文档站

使用 Node.js 24.2 或更高版本。按项目情况选择一条路径。

- **现在试用**，[安装预览版](#安装预览版)，需要 openElement 源码和 pnpm。
- **已有库**，Oros 0.1.0 发布后[从 npm 安装](#为已有库添加文档)。
- **新建独立站**，Alpha20 发布后[使用模板](#新建文档站)。

## 安装预览版

下载 [Alpha20 源码](https://github.com/open-element/openelement/tree/codex/alpha20-integration)。在仓库根目录按[开发环境说明](https://github.com/open-element/openelement/blob/codex/alpha20-integration/CONTRIBUTING.md)准备 Node.js 和 pnpm，运行 `pnpm install --frozen-lockfile`，再打包。

```sh
node oros/stage.js .
```

将生成的 `{{OROS_ARCHIVE}}` 复制到含 `package.json` 的项目目录。在该目录安装并核对命令行帮助。

```sh
npm install -D ./{{OROS_ARCHIVE}}
npx oros --help
```

看到 `build` 和 `preview` 后，为站点预留空的 `dist` 目录，接着写第一页。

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

## 发布到 npm 后

### 为已有库添加文档

Oros 0.1.0 发布到 npm 后，在已有库的根目录安装这一个开发依赖，为站点预留空的 `dist` 目录。

```sh
npm install -D @openelement/oros
```

接下来[写一个页面](#写一个页面)。只想随库发布文档？可以单独生成[离线手册](./manual.md)。

### 新建文档站

Alpha20 脚手架与 Oros 0.1.0 均发布到 npm 后，可用以下命令创建项目。

```sh
npm create @openelement@latest my-docs -- --template oros
cd my-docs
npm run dev
```

编辑 `docs/index.md` 并保存，浏览器会自动刷新。运行 `npm run build` 和 `npm run preview` 检查静态站点。模板已经包含 Oros，可以直接[添加搜索](./guide.md)。
