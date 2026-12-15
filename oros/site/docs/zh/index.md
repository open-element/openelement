---
title: 快速开始
lang: zh
order: 1
translationKey: index
---

# 用 Oros 构建第一个文档站

Oros 把 Markdown 生成为静态文档站。你还可以把同一份说明随 npm 包一起交付，让 Agent 离线查阅与本地安装版本一致的操作步骤。

## 安装构建工具

从含有 `package.json` 的库目录开始，确保 `dist` 为空。示例使用 Node.js 24。在已安装依赖的 [openElement 仓库](https://github.com/open-element/openelement/tree/main/oros)根目录运行 `node oros/stage.mjs`，把 `oros/` 下生成的归档复制到你的库根目录，命名为 `oros.tgz`。

```sh
npm install -D ./oros.tgz @doc-kit/core@1.4.1 \
  @openelement/element@1.0.0-alpha.19
```

Doc Kit Core 负责读取 Markdown。生成 HTML 时，构建工具会用到 openElement。如果只需要[离线手册](./manual.md)，可以跳过 HTML 依赖。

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

请把 HTML 示例放在围栏代码块中。Oros 不支持直接嵌入 HTML 或编写 MDX。

## 构建并检查

在 `package.json` 旁新建 `build.mjs`。

```js
import { buildSite } from '@openelement/oros/generator';

const pages = await buildSite();
console.log(pages.map(page => page.href));
```

运行 `node build.mjs`，确认输出包含 `/index.html`。打开 `dist/index.html` 阅读页面，在大纲里找到**重置**。查看 `dist/articles.json`，核对标题、语言与章节 ID。

接着用静态 HTTP 服务器把 `dist` 挂载到根路径，禁用 JavaScript 后测试导航。下一步可以[添加搜索和第二种语言](./guide.md)，或查阅[公开 API](./reference.md)。
