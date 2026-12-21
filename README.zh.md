<p align="center">
  <img src="./www/public/favicon.svg" alt="openElement 标志" width="64" height="64" />
</p>

# openElement

<p align="center">
  <a href="https://www.bestpractices.dev/projects/16052"><img src="https://www.bestpractices.dev/projects/16052/badge" alt="OpenSSF Best Practices: passing" /></a>
  <img src="https://img.shields.io/npm/v/%40openelement%2Frouter" alt="npm version" />
</p>

[English](./README.md) · 简体中文 · [中文文档](https://openelement.org/zh/guide/getting-started/) · [在线体验](https://openelement.org/zh/#home-live-demo)

**openElement 用 HTML 提供页面和表单，再用 Web Components 逐步添加交互。** Router 可以直接处理 Fetch 请求，也可以搭配 Lit 等已有渲染器。使用 Native 时，编译器把 TSX 组件转换为自定义元素。

报价页面禁用 JavaScript 后仍能提交表单。启用脚本后，数量编辑器可以自动更新总价。已有应用也可以单独使用 Element，无需安装 Router。

## 用 Node.js 24.2 或更高版本试一试

预发布版本的 API 可能调整。以下命令使用 npm 上已发布的脚手架并安装依赖。

```sh
npm create @openelement my-app
cd my-app
npm run dev
```

在新项目中创建 `app/routes/score.tsx`。用两次自带的计数器，就能做一个记分牌。

```tsx
import { definePage } from '@openelement/router';

export function Scoreboard() {
  return (
    <section>
      <h1>Scoreboard</h1>
      <h2>Home</h2>
      <my-counter></my-counter>
      <h2>Away</h2>
      <my-counter></my-counter>
    </section>
  );
}

export default definePage(Scoreboard, { head: { title: 'Scoreboard' } });
```

在开发服务器的地址后加上 `/score`。点击主队（Home）下方的 **+**，客队（Away）的分数仍然是 0。再禁用 JavaScript 并刷新页面，两队的初始分数依然能显示出来。

打开[计数器源码](./packages/create/templates/app/islands/my-counter.tsx.tmpl)，你会看到每个实例都用 `signal(0)` 保存自己的分数。`hydrate: "idle"` 让浏览器等到空闲时再给按钮绑定事件。标题本身不需要客户端代码。还可以对照看看[关于页](./packages/create/templates/app/routes/about.tsx.tmpl)，它整页都没有交互岛。

## 构建和部署

停止开发服务器，依次运行 `npm run build` 和 `npm start`。静态托管只需上传 `dist-public/`，请勿公开 `dist/server/`。如果用到了 `/api/ping` 这类需要在请求时执行的路由，还要运行服务端。[部署指南](https://openelement.org/zh/guide/deployment/)

## 从示例读到源码

- 跟着教程[写一个表单](https://openelement.org/zh/guide/tutorial/)，或浏览[小型示例](./examples/README.md)。
- [离线手册](./www/content/docs/guide/getting-started.zh.md)按当前安装版本查 API 和示例。[混合报价应用](./examples/mixed-quote/README.md)演示 Lit、Native、流式 SSR 和公开页面再生成。
- 浏览器和服务端共用的[路由实现](./packages/router/src/internal/router/url-pattern-router.ts)通过 [URLPatternList](https://github.com/open-element/url-pattern-list) 为 URL 匹配规则建立索引。

[编译器](./packages/compiler) · [Element 运行时](./packages/element) · [路由器](./packages/router) · [官网源码](./www)

## 性能测试

按[Chromium 基准测试说明](./benchmarks/keyed/README.md)在同一台机器上比较两个版本。测试在 1,000 行表格中每隔 10 行更新一行，测量同步事件处理和 DOM 更新的耗时，不含绘制。

## 参与开发

## 预览当前源码

当前源码预览的是 `1.0.0-alpha.20`。如果你改了框架代码，可以在仓库根目录运行以下命令，将本地构建的包安装到临时示例项目中试用。

```sh
pnpm install --frozen-lockfile
export STARTER_SMOKE_WORK_DIR="$(mktemp -d)"
pnpm exec vp run --no-cache --fail-if-no-match --filter @openelement/e2e-starter-smoke setup
cd "$STARTER_SMOKE_WORK_DIR/my-blog"
pnpm run dev
```

[贡献指南](./CONTRIBUTING.md) · [架构说明](./docs/architecture/README.md) · [更新日志](./CHANGELOG.md) · [安全策略](./SECURITY.md) · [MIT 许可证](./LICENSE)
