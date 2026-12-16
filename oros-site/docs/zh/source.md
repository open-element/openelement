---
title: 贡献者指南
lang: zh
order: 7
translationKey: source
---

# 在另一个项目中试用本地改动

这篇指南供修改 Oros 本身的贡献者使用。如果你想搭建文档站，请从[快速开始](./start.md)读起。

## 打包源码

按[仓库开发指南](https://github.com/open-element/openelement/blob/main/CONTRIBUTING.md)准备工作区依赖，然后在仓库根目录运行以下命令。

```sh
node oros/scripts/stage.js .
```

将生成的 `{{OROS_ARCHIVE}}` 复制到独立测试项目，和它的 `package.json` 放在一起。

## 检查命令行工具

进入测试项目，运行以下命令。

```sh
npm install -D ./{{OROS_ARCHIVE}}
npx oros --help
```

确认帮助中列出了 `build`、`preview` 和 `manual`。如果项目还没有文档，先运行 `npx oros init`，再运行 `npx oros build`。用 `npx oros preview` 查看生成的页面。你还可以用同一份包[测试离线手册](./manual.md)。
