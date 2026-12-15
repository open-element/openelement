---
title: 首页
lang: zh
layout: home
order: 0
translationKey: index
---

# 用 Oros 构建文档站

用 Markdown 写项目文档。Oros 会生成带搜索的静态网站，也能把离线手册打进 npm 包。

```sh
npm create @openelement@latest my-docs -- --template oros
cd my-docs
npm run dev
```

[快速开始](./start.md) [API 参考](./reference.md)

## 使用指南

- [编写文档](./guide.md) 添加页面、章节链接和译文
- [搜索与主题](./customize.md) 配置 Pagefind、独立首页和 Tailwind 样式
- [部署网站](./deploy.md) 设置域名、子路径和站点地图
- [离线手册](./manual.md) 随 npm 包提供编程助手能读取的文档
