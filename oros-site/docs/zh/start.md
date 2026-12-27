---
title: 快速开始
lang: zh
order: 1
translationKey: start
---

# 快速开始：搭建第一个文档站

Oros 将 Markdown 文件转换成静态网站。你正在读的这一页也是用 Oros 构建的。跟着下面的步骤，你会改好首页，在浏览器里看到变化，再生成可以直接部署的 HTML。

准备好 Node.js 22.12 或更高版本和 npm。根据你是否已有项目，选择下面一种方式。

## 新建文档站

在存放项目的目录里运行以下命令。

```sh
npm create @openelement@latest my-docs -- --template oros
cd my-docs
npm run dev
```

打开终端显示的本地地址。模板已经配好了中英文页面、搜索和 API 示例。切换到中文，接着[修改首页](#修改首页)。

## 在已有项目中安装 Oros

进入 `package.json` 所在目录，运行下面的命令就能安装 Oros。它是项目唯一需要的文档开发依赖。

```sh
npm install -D @openelement/oros
```

如果还没有文档，运行 `npx oros init` 生成示例页面和配置。如果已有 `docs/` 目录，跳过初始化，直接使用自己的文件。确保 `docs/index.md` 包含一个一级标题。

如果项目已经把代码输出到 `dist/`，请在首次构建前用 `oros.config.mjs` 为文档指定单独的目录。

```js
export default { output: 'docs-dist' };
```

运行 `npx oros dev` 启动开发服务器。

## 修改首页

使用双语模板时，打开 `docs/zh/index.md`。如果你只有一个首页，就打开 `docs/index.md`。在一级标题下面加上这段内容。

```md
## 试试计数器

从 2 开始。调用 `count(2)`，你会得到 3。
```

保存后浏览器会自动刷新。你可以在本页目录中看到「试试计数器」。点它，再复制地址栏中的链接，就能把读者直接带到这一节。

## 预览生产版本

按 Ctrl+C 停止开发服务器，在项目根目录运行以下命令。

```sh
npx oros build
npx oros preview
```

打开终端显示的网址。预览服务器读取的是 `dist/` 或你指定的输出目录。修改内容后，重新构建才能在预览里看到变化。

接下来可以[添加页面](./guide.md)、[部署文档站](./deploy.md)，也可以[随 npm 包交付离线手册](./manual.md)。
