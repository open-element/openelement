<p align="center">
  <img src="./www/public/favicon.svg" alt="openElement 标志" width="64" height="64" />
</p>

# OpenElement

<p align="center">
  <a href="https://www.bestpractices.dev/projects/16052"><img src="https://www.bestpractices.dev/projects/16052/badge" alt="OpenSSF Best Practices: passing" /></a>
  <img src="https://img.shields.io/npm/v/%40openelement%2Frouter" alt="npm version" />
  <img src="https://badgen.net/npm/dm/%40openelement%2Felement" alt="npm monthly downloads" />
  <img src="https://img.shields.io/badge/license-MIT-blue" alt="license: MIT" />
  <img src="https://img.shields.io/badge/node-%3E%3D24.2-informational" alt="node: >=24.2" />
</p>

[English](./README.md) | 简体中文

OpenElement 是一个 TSX 框架，先提供 HTML，再为需要交互的部分加载 JavaScript。它适合带搜索的文档站、内置价格计算器的商品页，以及向服务端提交数据的表单。

[在线试用计数器](https://openelement.org/zh/#home-live-demo) · [浏览示例](./examples/README.md)

## 通过 npm 开始

需要 Node.js 24.2 或更新版本。脚手架会自动安装依赖。

```sh
npm create @openelement my-app
cd my-app
npm run dev
```

在生成的项目中新建 `app/routes/hello.tsx`，用脚手架自带的计数器做一个页面。

```tsx
import { definePage } from '@openelement/router';

export function HelloPage() {
  return (
    <section>
      <h1>Hello, openElement</h1>
      <my-counter></my-counter>
    </section>
  );
}

export default definePage(HelloPage, { head: { title: 'Hello' } });
```

在开发服务器输出的地址后加上 `/hello`，打开页面。点击 **+**，计数会从 0 变成 1。禁用 JavaScript 后刷新，仍能看到 HTML 中的标题和初始计数。

## 从页面到部署

1. **页面。** Router 根据文件名匹配 `/hello`，可以在构建时或收到请求时生成 HTML。删掉 `<my-counter></my-counter>` 后，这条路由本身就不需要客户端代码了。
2. **局部交互。** 编译器将 `app/islands/my-counter.tsx` 编译成自定义元素。浏览器空闲时，Element 运行时为已渲染的计数器绑定按钮事件。试试修改 `signal(0)` 中的初始值。
3. **部署。** 停止开发服务器，运行 `npm run build`，再运行 `npm start`。静态托管只上传 `dist-public/`。`dist/server/` 应保持私有，`/api/ping` 等需要在请求时执行的路由还需部署服务端。详见[部署指南](https://openelement.org/zh/guide/deployment/)。

[添加表单](https://openelement.org/zh/guide/tutorial/) · [更新日志](./CHANGELOG.md)

默认命令使用 npm 的 `latest` 标签。运行 `npm view @openelement/create dist-tags` 比较版本，或用 `npm create @openelement@alpha my-app` 选择 alpha 渠道。

## 预览当前源码

当前源码预览的是 `1.0.0-alpha.19`。如需验证本地源码改动，可以用 setup 任务构建当前检出的包，并将其安装到临时示例应用。[发布状态](./docs/release/release-state.json)

```sh
pnpm install --frozen-lockfile
export STARTER_SMOKE_WORK_DIR="$(mktemp -d)"
pnpm exec vp run --no-cache --fail-if-no-match --filter @openelement/e2e-starter-smoke setup
cd "$STARTER_SMOKE_WORK_DIR/my-blog"
pnpm run dev
```

编辑 `app/routes/index.tsx` 即可体验文件路由。停止开发服务器后，在生成的应用目录运行 `pnpm test`、`pnpm run build` 和 `pnpm start`。[脚手架包](./packages/create/README.md)

按[Chromium 列表更新测试说明](./benchmarks/keyed/README.md)，在相同浏览器和负载下比较两个版本。脚本测量同步事件处理和 DOM 更新耗时，不含绘制。[Alpha19 发布说明](https://github.com/open-element/openelement/releases/tag/alpha.19)另列 JFB 和 e18e 的实测结果。

## 仓库结构

| 目录 | 用途 |
| --- | --- |
| [packages](./packages) | [Element 运行时](./packages/element)、[编译器](./packages/compiler)、[协议契约](./packages/protocol)、[Router](./packages/router)、[脚手架 CLI](./packages/create)和[实验性 UI](./packages/ui) |
| [tests](./tests) | 跨包测试、脚手架冒烟测试和部署测试项目 |
| [tools](./tools) | 仓库检查、发布打包和打包消费者测试 |
| [docs](./docs/architecture/README.md) | 当前架构和[决策记录](./docs/adr/README.md) |
| [www](./www) | 官方文档站点及其浏览器测试 |

访问[官网](https://openelement.org)或阅读[贡献指南](./CONTRIBUTING.md)。如需报告安全问题，请参阅[安全策略](./SECURITY.md)。[MIT 许可证](./LICENSE)
