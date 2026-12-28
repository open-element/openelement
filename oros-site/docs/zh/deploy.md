---
title: 部署站点
lang: zh
order: 4
translationKey: deploy
---

# 部署文档站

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

`origin` 只写协议和域名，路径写在 `base` 里。部署到根目录时用 `/`。Oros 会把当前生效的主题（内置默认主题，或你声明的 `theme` 入口）构建为输出目录里的 `oros-theme.css`，公开地址就是 `/library/oros-theme.css`；设置 `theme: false` 可省略它。`stylesheet` 会按原样加载，请直接写出它的公开路径，例如 `/library/site.css`。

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
| 构建环境 | Node.js 22.12 或更高版本 |

已有项目可以使用 `npx oros build` 和 `output` 指定的目录。把目录里的内容上传到公开路径。在这个例子中，`dist/index.html` 应当能通过 `/library/index.html` 访问。

## 把站点放到子目录

假设主站已经把 `public/` 发布到域名根目录，文档项目就在主站旁边。把构建产物复制到主站的 `public/library/`，保留文件之间的相对位置。不要把整个 `dist` 文件夹再套进去。

上传后，在新标签页里逐一打开这三个地址。

1. **首页** `/library/` 应该显示 `dist/index.html` 的内容。
2. **文章** `/library/zh/guide.html` 对应 `dist/zh/guide.html`。如果使用未修改的模板，页面标题是「预览站点」。
3. **搜索索引** 打开 `/library/pagefind/pagefind-entry.json`。确认返回的是 JSON，并查看 `languages` 里是否有 `zh`。

如果显示主站首页，检查主站是否把所有请求都重写到了首页。让服务器优先返回已存在的静态文件，再处理主站的兜底路由。

## 检查站点地图

打开域名下的 `/library/sitemap.xml`，每篇译文都应该有自己的网址。任选一条，核对它是否与页面的规范链接一致。可以对照[本站的站点地图](https://oros.openelement.org/sitemap.xml)。

- **找不到站点地图？** 设置 `origin` 后重新构建。
- **页面缺少样式？** 检查样式表的公开路径，确认 CSS 文件已经上传。
- **搜不到内容？** 检查[搜索索引](./customize.md)。
