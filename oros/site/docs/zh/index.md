---
title: 快速开始
lang: zh
order: 1
translationKey: index
---

# 用 Oros 构建第一个文档站

准备好 Node.js 24.2 或更高版本和 pnpm。从 openElement 源码构建预览版后，在自己的项目里安装一个压缩包，就能把 Markdown 文件生成网页。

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

确认帮助里列出了 `build` 和 `preview`。

## 选择输出目录

Oros 默认将站点写入 `dist`。如果你的库已经在用这个目录，请保留原有文件。在 `package.json` 旁新建 `oros.config.mjs` 并写入以下配置。已有配置时，只需添加 `output` 字段。

```js
export default { output: 'docs-dist' };
```

请为站点选一个专用的空目录。采用上面的配置后，下文中的 `dist` 都要换成 `docs-dist`。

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
npx oros preview
```

在浏览器中打开终端显示的本地地址，访问 `/index.html`。在本页目录里找到**重置**，禁用 JavaScript 后刷新，展开**本页目录**，确认链接仍能跳转。在 `dist/articles.json` 里核对标题、语言与章节 ID。如果采用了上面的独立目录配置，请查看 `docs-dist/articles.json`。

按 `Ctrl+C` 停止预览。下一步可以[添加搜索和第二种语言](./guide.md)，或查阅[公开 API](./reference.md)。

## 发布到 npm 后

### 为已有库添加文档

Oros 0.1.0 发布到 npm 后，在已有库的根目录安装这一个开发依赖。

```sh
npm install -D @openelement/oros
```

接下来[选择输出目录](#选择输出目录)，再写第一页。只想随库发布文档？可以单独生成[离线手册](./manual.md)。

### 新建文档站

Alpha20 脚手架与 Oros 0.1.0 均发布到 npm 后，可用以下命令创建项目。

```sh
npm create @openelement@latest my-docs -- --template oros
cd my-docs
npm run dev
```

编辑 `docs/index.md` 并保存，浏览器会自动刷新。运行 `npm run build` 和 `npm run preview` 检查静态站点。模板已经包含 Oros，可以直接[添加搜索](./guide.md)。
