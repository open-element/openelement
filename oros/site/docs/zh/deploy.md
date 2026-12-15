---
title: 部署站点
lang: zh
order: 4
translationKey: deploy
---

# 发布文档站

构建完成后，把生成的文件交给静态托管服务就能上线。以本站为例，[英文首页](https://oros.openelement.org/)放在根目录，[中文首页](https://oros.openelement.org/zh/)放在 `/zh/` 下。

## 设置公开地址

假设读者将通过 `https://docs.example.org/library/` 访问你的文档，请把下面的设置合入 `oros.config.mjs`。

```js
export default {
  origin: 'https://docs.example.org',
  base: '/library/',
  search: true,
};
```

`origin` 只写协议和域名，路径写在 `base` 里。部署到根目录时用 `/`。如果加了样式表，也要写出它的公开路径，例如 `/library/theme.css`。

## 构建并上传

```sh
npx oros build
npx oros preview
```

在预览地址打开配置的路径，从侧栏进入另一页，再刷新一次。如果托管服务直接从仓库构建，可以按下表配置。

| 设置 | 模板项目 |
| --- | --- |
| 构建命令 | `npm run build` |
| 发布目录 | `dist` |
| 构建环境 | Node.js 24.2 或更高版本 |

已有项目可以使用 `npx oros build` 和 `output` 指定的目录。把目录里的内容上传到公开路径。在这个例子中，`dist/index.html` 应当能通过 `/library/index.html` 访问。

## 检查站点地图

打开域名下的 `/library/sitemap.xml`，每篇译文都应该有自己的网址。任选一条，核对它是否与页面的规范链接一致。可以对照[本站的站点地图](https://oros.openelement.org/sitemap.xml)。

- **找不到站点地图？** 设置 `origin` 后重新构建。
- **页面缺少样式？** 检查样式表的公开路径，确认 CSS 文件已经上传。
- **搜不到内容？** 检查[搜索索引](./customize.md)。
