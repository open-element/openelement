---
title: API 参考
lang: zh
order: 6
translationKey: reference
---

# Oros API 参考

按构建任务选择包子路径。使用 `@openelement/oros/generator` 生成页面，使用 `@openelement/oros/reference` 输出 HTML 片段，使用 `@openelement/oros/manual` 通过 Doc Kit 生成手册，使用 `@openelement/oros/islands` 校验与展开自定义元素交互岛，使用 `@openelement/oros/vite` 接入 `watchContent` 监听和 `oros` Vite 适配器。

## buildSite

`await buildSite(options)` 写入静态页面和 `articles.json`，返回一个数组。每一项都含有 `href`、`title`、`lang`、`outline` 和译文分组 `group`。在包含文档的目录里调用它。

| 选项 | 含义 |
| --- | --- |
| `input` | 文档文件匹配模式数组。默认为 `['docs/**/*.{md,mdx,mdoc}']`。 |
| `output` | 输出目录，默认为 `dist`。 |
| `base` | URL 目录，如 `/` 或 `/library/`。保留首尾斜杠。 |
| `title` | 页面布局共用的站点名称。 |
| `origin` | 用于生成规范链接的站点源地址，需包含协议。 |
| `icon` | 包含 `base` 的站点图标 URL，例如 `/mark.svg`。 |
| `image` | 没有 front matter `image` 的页面使用的默认社交预览图：站点绝对路径或 `https://` URL；设置 `origin` 时解析为 `og:image` 与 `twitter:image`。`twitter:title` 与 `twitter:description` 始终输出；设置图片后 `twitter:card` 切换为 `summary_large_image`。 |
| `assets` | 静态资源目录，其中的文件会复制到输出目录。 |
| `assetFiles` | 把额外的公开文件名映射到本地文件 URL，适合放在 `assets` 之外的字体和许可证。 |
| `theme` | 本地 CSS 入口，由 Vite 和 Tailwind 编译为 `oros-theme.css`。省略时使用内置 Basecoat 主题；设为 `false` 时不加载主题样式。 |
| `stylesheet` | 页面加载的样式表 URL。 |
| `colorScheme` | `<meta name="color-scheme">` 的值。启用主题时默认为 `'light dark'`。 |
| `nav` | 渲染在站点页头的顶层导航链接：`[{ label, href }]`。 |
| `scripts` | 按顺序加载的本地脚本，例如 `['/library/theme.js']`，或用 `[{ src: '/site-ui.js', defer: true }]` 延迟加载脚本。把文件放在资源目录里，路径要包含 `base`。 |
| `headScripts` | 来自 `assets` 的根相对 `.js` URL，在样式表之后的 `<head>` 中同步输出，用于首绘前引导。启用主题时会先输出 `oros-early.js`；不输出内联脚本，因此 `script-src 'self'` 等严格 CSP 仍然有效。 |
| `fontPreloads` | 来自 `assets` 或 `assetFiles` 的根相对 `.woff2` URL，输出为 `<link rel="preload" as="font" type="font/woff2" crossorigin="anonymous">`。 |
| `decorateHtml` | 可信构建回调 `(html, page)`，接收每份完成的文档及其 `{ path, href, lang, title, description }` 元数据并返回要写入的 HTML；用于给生成的标记补充组件库类名。插值前请转义或校验，且绝不要从页面内容传入回调。 |
| `header` | 接收 `lang`、`title` 和 `href` 并返回 HTML 的可信函数。 |
| `labels` | 按 BCP 47 locale 提供的部分界面翻译，例如 `{ ar: { search: 'بحث' } }`。 |
| `feed` | 设为 `true` 或 `{ path, title, description }` 时，为带日期且非草稿的文章输出 RSS 2.0 feed（需要 `origin`，默认 `rss.xml`）。 |
| `drafts` | 是否在生成站点中包含 `draft: true` 页面。默认 `false`。 |
| `cleanCanonicalUrls` | 在规范链接、语言备选链接和 sitemap 中使用目录式无扩展名 URL；输出文件和导航链接仍保留 `.html` 路径。 |
| `islands` | 已接纳的异构 Web Component 交互岛定义（`{ tag, render?, script?, stylesheet? }`），支持构建期渲染和按页面交付脚本/样式表。 |
| `mdx` | 显式启用可信 MDX。`true` 或 `{ components }` 使用默认的零 React 原生 HTML/Web Components 运行时；`{ renderer: 'react' }` 启用旧版 React MDX 组件。模块以 Node 权限执行。 |
| `alignedSections` | 译文章节顺序相同时可设为 `true`。切换语言时优先匹配相同 ID，目录等长时再按位置匹配。 |
| `search` | 设为 `true` 时使用 Pagefind 建立索引并立即加载其组件 UI；设为 `'lazy'` 时仍输出索引和搜索标记，但把 Pagefind UI 样式表和模块推迟到读者首次搜索意图时再加载。默认关闭。 |

参考[搜索与主题](./customize.md)中的完整配置。设置 `origin` 后还会生成[站点地图](./deploy.md)。

### 语言与阅读方向

通过 `labels` 覆盖界面文案。例如 `labels: { ar: { search: 'بحث' } }` 会用于 `ar-EG` 页面。未指定的词条先查找基础语言，再回退到英文。页面的 `lang` 决定阅读方向，代码保持从左到右。

### MDX 与 Markdoc

只在信任文档作者和所有导入模块的项目中启用 MDX。`build`、`dev` 和 `manual` 都会用当前 Node 进程的权限执行代码。普通 Markdown 无需启用这个选项。Oros 0.2.0 默认使用零 React 的原生 HTML/Web Components 运行时渲染 MDX；只有确实需要旧版 React MDX 组件时，才传入 `mdx: { renderer: 'react' }`。

下面的配置把 `Label` 注册为可用组件，并把 Markdoc 的 `note` 标签映射到 HTML 旁注。

```js
export default {
  mdx: { components: { Label: ({ value }) => value } },
  markdoc: { tags: { note: { render: 'aside' } } },
};
```

在 `docs/demo.mdx` 中可以导入本地模块、导出值并计算表达式。组件在构建时输出静态 HTML。只用导入的组件时可简写为 `mdx: true`。

```mdx
export const count = 2

# Demo

<Label value={count + 1} />

[Help](./help.mdoc)
```

创建 `docs/help.mdoc`，然后运行 `npx oros build` 和 `npx oros manual`。

```md
# Help

{% note %}
Open the guide.
{% /note %}
```

## buildArticles

如果其他工具负责页面布局，可以用这个函数取得内存中的文章。请先预留布局占用的 ID，再由 Oros 分配标题锚点。

```js
import { buildArticles } from '@openelement/oros/generator';

const articles = await buildArticles(['docs/**/*.{md,mdx,mdoc}'], {
  reservedIds: ['content', 'menu'],
});
for (const { path, outline } of articles) {
  console.log(path, outline.map(item => item.id));
}
```

每篇文章还包含 `metadata`、`title`、`lang`、`html` 和 `hasHeading`。大纲中每项都有 `id`、`label` 以及值为 2 或 3 的标题层级 `level`。每个进程运行一次 Doc Kit 构建。

### 文章选项

两个构建函数都接受 `language(path)`、`headingId(label, usedIds)`、`sectionAnchor(language, heading)`、`normalizeHref(href, context)` 和 `transformText(text)`。`context` 是当前文章的 `{ path, lang }`；链接在 Markdown AST 上解析，因此不会改写代码示例。文本转换也会处理行内代码与代码块。

`highlight(code, language, escapedBlock)` 回调可以返回高亮后的 HTML。请转义源文本。遇到不认识的语言时，原样返回第三个参数。回调是可执行的构建代码，请勿从投稿文档中读取。

### createCodeHighlighter

自定义布局时，从 `@openelement/oros/highlight` 导入 `createCodeHighlighter`。
在一次构建中复用 `const painter = await createCodeHighlighter(['html', 'ts'])`。
对已加载的语言调用 `painter.render(code, 'html')`，结束后调用 `painter.dispose()`。
在主题中引入 `@openelement/oros/highlight.css`。第二个参数可设置分词超时毫秒数。
外部内容请保留默认值。仅对可信代码片段使用零来取消超时限制。

## indexSite

如果由其他工具输出最终页面，从生成器子路径导入并调用 `await indexSite('dist')`。Pagefind 通过脚本所在位置推断部署路径。返回对象按语言列出 `hash`、`wasm` 和 `page_count`。请为索引文件预留 `pagefind/` 目录。

## 参考文档渲染函数

`@openelement/oros/reference` 的两个具名导出都接收构建时提供的结构化记录，返回 HTML 字符串。

- `renderApiReference(packages, options)` 按包与子路径整理导出。提供包 ID、包名和带标签的子路径，每个导出都要有名称与锚点。可以补充签名、选项说明和源码位置。
- `renderDiagnostics(records, options)` 为诊断代码与消息配上 `nextStep`，告诉读者下一步如何处理。还可以提供指南链接。

```js
import { renderDiagnostics } from '@openelement/oros/reference';

const fragment = renderDiagnostics([{
  code: 'COUNTER_RANGE',
  message: '起始值为负数。',
  nextStep: '请传入零或正数。',
}]);
```

## Doc Kit 输出目标

生成器和手册子路径各自默认导出一个 Doc Kit 目标。使用 `doc-kit generate -t` 选择目标。HTML 目标分别渲染各篇文档。[手册目标](./manual.md)生成索引，并为每篇文档写入一个记录文件。
