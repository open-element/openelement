---
title: 'CLI、配置与测试'
lede: '完整的 oe 命令参考、框架选项放在哪里、脚手架参数，以及实用的测试模式。'
---

## oe CLI

`@openelement/router` 包提供两个 bin 名称：`openelement` 和 `oe`，它们指向同一个 CLI 入口，行为完全一致。生成的项目在脚本（`dev`、`build`、`start`）中调用 `oe`。每条命令都会先检查 Node.js 版本下限：要求 Node.js 22.12 或更新版本，低于要求的宿主会在做任何工作前以状态码 1 退出并打印可操作提示。

请在应用目录下运行命令。

### 命令与参数

| 命令 | 支持的参数 | 行为 |
| --- | --- | --- |
| `oe dev` | `--port <number>`（默认 `5173`）、`--host [host]`（裸参数监听所有地址）、`--strictPort`、`--open [path]`、`--debug`、`--help` / `-h` | 为当前目录的应用启动带 SSR 与 HMR 的 Vite 开发服务器。它加载项目的 `vite.config.ts`（其中注册 `openElement()`），并使用 Vite 自己的 URL 横幅。未知参数以状态码 1 失败并列出支持的参数。`--open` 打开浏览器；`--debug` 失败时打印原始堆栈。需要安装 Vite（起步模板把它放在 devDependencies）。 |
| `oe build` | `--diagnostics=json`、`--diagnostics-file=<path>` | 执行生产构建：路由/交互岛扫描、客户端打包与 SSR/SSG 阶段。把构建工作区写到 `dist/`（需要请求时入口时包含 `dist/server/`，并包含 `publish-manifest.json`），把经过校验的公开快照写到 `dist-public/`。成功退出码 0，失败退出码 1。 |
| `oe start` | `--mode=start`（默认）、`--mode=preview`（或 `--mode preview`）、`--debug`、`--help` / `-h` | 校验并提供构建产物。默认 `start` 模式用 `node:http` fetch 服务器提供 `dist-public/` 和 `dist/server/index.js` 中的请求时路由，不需要 Vite 运行时。`--mode=preview` 在本地提供纯静态构建，遇到包含 `dist/server/index.js` 的构建直接拒绝。两种模式在缺少 `dist/` 时都以状态码 1 退出。 |
| `oe publish --check` | `--check`（必填，不接受其他参数） | 按 `dist/publish-manifest.json` 校验 `dist-public/` 并打印已校验文件数量。其他用法打印 `Usage: oe publish --check` 并以状态码 2 退出；校验失败打印错误并以状态码 1 退出。 |
| `oe version` | `--version`、`-v` | 打印当前安装的 `@openelement/router` 版本，也可以写成 `oe --version` / `oe -v`。 |
| `oe help` | `--help`、`-h` | 打印顶层用法，也可以写成 `oe --help` / `oe -h`。 |

`oe build --diagnostics=json` 在构建产生任何诊断（警告或失败）时向 stderr 写一行 JSON 诊断报告；`--diagnostics-file=<path>` 把同一份报告写到文件。两个通道可以同时使用；没有诊断时什么都不写。`--diagnostics` 必须写成 `=json`，不支持的值会以用法错误让构建失败。`--publish-partial` 是组合式站点构建使用的内部管线参数，应用构建不应传入。

### start 与 preview 模式

`oe start` 从环境变量读取监听地址，并拒绝 `--port` 与 `--host` 参数（以状态码 2 退出，并提示改用环境变量或 `--mode=preview`）：

- `OPEN_ELEMENT_PORT`（回退到 `PORT`，默认 `4173`）。
- `OPEN_ELEMENT_HOST`（生产 `start` 默认 `0.0.0.0`；preview 默认 `localhost`）。
- `OPEN_ELEMENT_PUBLIC_ORIGIN` 与 `OPEN_ELEMENT_TRUST_PROXY` 配置请求来源策略（见[安全](/zh/guides/security/)）。

`oe start --mode=preview` 保留本地预览体验：`--port <number>`（默认 `4173`）、`--host [host]`、`--strictPort`（端口被占用时直接退出，而不是向上探测），默认只绑定回环地址。无法识别的 preview 参数会被报告为已忽略。两种模式都接受 `--debug` 在失败时打印原始堆栈。绑定错误（`EADDRINUSE`、`EACCES`）会输出一行可操作的提示。

```sh
oe dev --port 5174
oe build --diagnostics=json --diagnostics-file=oe-diagnostics.json
oe start
OPEN_ELEMENT_PORT=8080 OPEN_ELEMENT_HOST=127.0.0.1 oe start
oe start --mode=preview --port 4173 --strictPort
oe publish --check
oe version
```

## vite.config.ts 与 openelement.config.ts

框架选项只能有一个归属。`vite.config.ts` 注册 `@openelement/router/vite` 的插件列表；可选的 `openelement.config.ts` 默认导出用 `@openelement/router` 的 `OpenElementUserConfig` 类型标注的配置对象。如果已经存在非空的 `openelement.config.ts`，又向 `openElement()` 传入内联框架选项，构建会直接报冲突错误（`CONFIG_CONFLICT`）；未知配置键以 `CONFIG_UNKNOWN_KEY` fail closed，值类型错误报 `CONFIG_INVALID`。

起步模板的 `vite.config.ts` 只保留 Vite 设置并注册插件：

```ts
// vite.config.ts
import { openElement } from '@openelement/router/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  base: '/',
  plugins: [...openElement()],
});
```

它的 `openelement.config.ts` 保存框架选项：

```ts
// openelement.config.ts
import type { OpenElementUserConfig } from '@openelement/router';

export default {
  tailwind: { theme: ['app/styles/theme.css'] },
  head: {
    title: 'openElement starter',
    description: 'Start with a prerendered page and add interactivity with islands.',
    favicon: '/openelement-mark.svg',
  },
} satisfies OpenElementUserConfig;
```

`openelement.config.ts` 是可选的。没有这个文件时，直接把框架选项传给 `openElement({ ... })`；有这个文件时，用不带参数的 `openElement()` 调用。下表对比各选项可以写在哪里：

| 关注点 | 内联 `openElement({ ... })` | `openelement.config.ts`（`OpenElementUserConfig`） |
| --- | --- | --- |
| 源码根目录 | `routesDir?`、`islandsDir?` | `dirs?: { routes?, islands?, components? }`；相关约定（`styles/tokens.css`、`layout.tsx`、`head.tsx`）跟随配置根目录的公共基路径。 |
| 布局 | `layout?`（`false \| 'default' \| { tagName, import, props? }`）、`layouts?` | `layout?: false \| { import, props? }`（布局标签名由导入模块的 basename 推导）；不接受 `layouts`。 |
| 组件包 | `packageIslands?: string[] \| 'auto' \| 'manual'` | 同样的 `packageIslands` 选项。 |
| 文档 head（结构化） | `head?: OpenElementHeadConfig`（`title`、`description`、`lang`、`favicon`、`ogImage`、`stylesheets`、`scripts`） | 相同的 `head` 形状与键。结构性条目（`meta`、`link`、`style`）放在 `app/head.tsx`。 |
| Token 样式表 | 没有对应内联选项 | `styles?: { tokens?: string }`（默认 `app/styles/tokens.css`）。 |
| i18n | `i18n?: { locales: string[]; defaultLocale?: string }` | `i18n?: { locales: string[]; defaultLocale: string }`（两个字段都提供）。 |
| Tailwind | `tailwind?: boolean \| { theme?: string[] }` | 同样的 `tailwind` 选项。 |
| 渲染器 | `renderer?: 'native'`（唯一支持的值，通常省略） | 相同，可选。 |
| View Transitions | `viewTransition?: boolean` | 同样的 `viewTransition` 选项。 |
| Speculation Rules | `speculation?: boolean \| 'headers' \| { prerender?, prefetch?, exclude?, eagerness? }` | 只接受 `speculation?: boolean \| 'headers'`。 |
| 构建输出 | `build?: { outDir?: string; manifestBudget?: { islandKB?, totalJsKB?, pageKB? } }` | 只接受 `build?: { manifestBudget?: Record<string, number> }`。 |
| 中间件 | `middleware?: { cors?, corsOrigin?, corsOriginModule?, requestId?, logger?, securityHeaders?, csp?: { policy?, nonce?, reportOnly? }, use? }` | 只接受 `middleware?: { corsOrigin?: string \| string[] }`。 |
| CSRF | `csrf?: false \| { allowedOrigins?: readonly string[] }` | 不接受；请把 `csrf` 写在内联选项里（并把所有框架选项都放在那里）。 |
| 构建扩展 | `budgets?`、`ledger?`、`adapters?`、`criticalAssets?`、`ssg?: { dynamicRouteFailure?: 'fail' \| 'warn' }`、`ssr?: { noExternal? }`、`island?: { upgradeStrategy? }` | 不接受。 |

`openelement.config.ts` 存在但没有任何条目时，仍可接受内联选项；只要文件里带上任何选项，就应把所有框架选项移进文件并让 `openElement()` 保持空参调用。旧的 inline `html` 键会被 `openElement()` 拒绝；请改用 `head` 或 `app/head.tsx` 约定。文件约定负责的默认值包括：设计 token 位于 `app/styles/tokens.css`（除非列进 `tailwind.theme`，否则自动进入文档 head）、布局位于 `app/layout.tsx`、结构性 head 位于 `app/head.tsx`、站点标题取自 `package.json` 的 `name`。

`head.scripts` 只接受结构化的外部脚本描述：

```ts
// openelement.config.ts (head.scripts excerpt)
export default {
  head: {
    scripts: [
      { src: '/theme-init.js', injectsIslands: false },
      { src: '/vendor.js', defer: true, crossOrigin: 'anonymous', integrity: 'sha384-...' },
    ],
  },
} satisfies OpenElementUserConfig;
```

每一项支持 `src`（必填）、`defer`、`crossOrigin`（`anonymous` 或 `use-credentials`）、`integrity` 与 `injectsIslands`（默认 `true`；如果脚本只是静态辅助、从不创建自定义元素，设为 `false` 可让零交互岛页面保持零 JS）。`head.scripts` 不接受内联脚本代码；结构性 head 内容请用 `public/` 里的文件或 `app/head.tsx`。

## @openelement/create CLI 参数

脚手架发布为 `@openelement/create`，bin 为 `openelement-create` 与 `create-openelement`。`npm create @openelement <project-name>` 会通过 npm 的 scope 别名解析到它。已验证的调用写法包括：

```sh
npm create @openelement my-app
npx @openelement/create my-app --no-install
pnpm dlx --package=@openelement/create openelement-create my-app
```

CLI 全程无交互，支持以下参数：

| 参数 | 默认值 | 含义 |
| --- | --- | --- |
| `<project-name>`（位置参数） | `showcase` 与 `http` 必填；`oros` 默认 `my-docs` | 目标目录：新目录、已存在的空目录，或代表当前目录的 `.`（同样必须为空）。名称必须是小写 npm 包名（最多 214 个字符，不能含 `/`、`\`、`..` 或盘符前缀）。非空目录会被拒绝并列出冲突条目。 |
| `-t, --template <name>`、`--template=<name>` | `showcase` | `showcase`、`http` 或 `oros`。 |
| `--http <mode>`、`--http=<mode>` | `wintercg` | `http` 模板的服务端入口模式：`wintercg`、`hono` 或 `fetch`。隐含 `--template http`；裸 `--http` 选择 `wintercg`。不能与 `--template showcase` 或 `--template oros` 同时使用；未知模式会在写任何文件前失败。 |
| `--install` / `--no-install` | 安装依赖 | 生成后安装依赖。包管理器优先取调用 CLI 的包装器（`npm create`、`pnpm dlx`、`yarn`、`bunx`），直接从 `node` 调用时按 `PATH` 顺序取第一个存在的 `pnpm`、`npm`、`yarn`、`bun`。没有 `--pm` 参数；请通过对应包管理器调用 CLI 来选择，或者跳过安装并执行结束提示里打印的、包管理器对应的安装命令。 |
| `--start` | 关闭 | 安装成功后启动开发服务器。与 `--no-install` 冲突。 |
| `--git` / `--no-git` | 执行 `git init` | 目标不在已有仓库内且已写出 `.gitignore` 时初始化 git 仓库；位于已有检出目录内会给出提示并跳过。 |
| `-h, --help` | — | 打印用法。 |
| `-v, --version` | — | 打印生成器版本。 |

即使宿主 Node 版本不受支持，`--help` 与 `--version` 也会正常回答。其他情况下版本下限会在解析参数、写文件之前检查：CLI 要求 Node.js 22.12 或更新版本，选择 `oros` 时要求 Node.js 22.18 或更新版本。`--install` 与 `--no-install` 互斥（`--git`/`--no-git` 同理）。

### 模板

| 模板 | 文件与行为 |
| --- | --- |
| `showcase`（默认） | 21 个文件：`.gitignore`、`.node-version`（`22.12.0`）、`AGENTS.md`、`README.md`、`package.json`、`tsconfig.json`、`vite.config.ts`、`openelement.config.ts`、`app/styles/theme.css`、`app/head.tsx`、`app/layout.tsx`、`app/routes/{index,about,404}.tsx`、`app/routes/api/ping.ts`、带 `.css` 的 `app/components/{my-counter,live-timer}.tsx`、`public/openelement-mark.svg` 和 `tests/ping.test.ts`。脚本：`dev`、`build`、`start`、`test`、`typecheck`、`lint`、`fmt`。 |
| `http` | 12 个文件：`.gitignore`、`.node-version`（`22.12.0`）、`README.md`、`AGENTS.md`、`package.json`、`tsconfig.json`、`vite.config.ts`、`render.ts`、`page.ts`、`public/app.css`、`tests/render.test.ts` 与 `server.ts`。只有 `server.ts` 和 `package.json` 随 `--http` 变化：`wintercg` 使用 `@openelement/router/http` 的 `createRouteMiddleware` 并导出精简的 `fetchHandler(request)`；`fetch` 在同样中间件外再加 async 三参数 `(request, env?, platform?)` 处理器；`hono` 直接导出 Hono 应用，并且是唯一导入 `hono`、把它声明为直接依赖的模式。构建使用 `httpApp({ server: 'server.ts', prerender: ['/'] })`，把预渲染页面写入 `dist-public/`，把服务端入口写入 `dist/server/index.js`。 |
| `oros` | 基于 `@openelement/oros >=0.2.2` 的文档站起步模板（只声明这一个包，位于 `devDependencies`）。要求 Node.js 22.18+，`.node-version` 固定 `22.18.0`。脚本：`dev`、`build`、`preview`、`manual`（调用 Oros CLI）。生成 `docs/index.md`、`docs/guide.md`、`docs/api.md` 及 `docs/zh/` 下的中文对应文件，以及 `oros.config.mjs`（`title`、`base`、`search`）。编辑 `docs/index.md` 或 `docs/zh/index.md`，并在 `oros.config.mjs` 中配置标题、base 路径和搜索。 |

## 测试模式

起步模板的 `test` 脚本在 Node.js 22.12 及更新版本上是 `node --experimental-strip-types --test`。该参数只剥离 TypeScript 类型，**不会转换 JSX**，因此由这个运行器直接执行的测试文件应是 `.ts` 或 `.mjs`；请把 JSX 页面排除出 Node 直接导入，改为测试其逻辑、构建产物或浏览器行为。

### 页面、loader 与 action

- 把共享计算、解析与校验放进普通 `.ts` 模块（例如教程里的 `app/quote.ts`），用 `node:test` 与 `node:assert/strict` 直接测试。
- 写在 `.ts` 里的 API 路由可以直接导入并调用，起步模板的 `tests/ping.test.ts` 就是这样做的：

```ts
// tests/ping.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import ping from '../app/routes/api/ping.ts';

test('GET /api/ping returns the JSON health response', async () => {
  const response = ping();
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /^application\/json(?:;|$)/i);
  assert.deepEqual(await response.json(), {
    pong: true,
    framework: 'openElement',
    route: '/api/ping',
  });
});
```

- 请求时页面、loader 与 action 请在 `oe build` 之后测试构建出的服务端处理器。`dist/server/index.js` 的默认导出是 WinterCG 处理器；把测试写成 `.mjs`，这样 TypeScript 不需要为生成文件提供类型声明。脚本发起的 action 请求必须发送同源 `Origin` 头才能通过 CSRF 检查：

```js
// tests/edit.integration.test.mjs — run `npm run build` first
import assert from 'node:assert/strict';
import { test } from 'node:test';
import handler from '../dist/server/index.js';

const origin = 'https://app.example';
const call = (request) =>
  typeof handler === 'function' ? handler(request) : handler.fetch(request);

test('invalid quantity returns 422 and preserves input', async () => {
  const response = await call(
    new Request(`${origin}/edit`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ quantity: '0' }),
    }),
  );
  assert.equal(response.status, 422);
  const html = await response.text();
  assert.match(html, /Quantity must be/);
  assert.match(html, /value="0"/);
});

test('valid quantity returns a 303 PRG redirect', async () => {
  const response = await call(
    new Request(`${origin}/edit`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ quantity: '2' }),
    }),
  );
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), '/edit?total=50');
});
```

静态输出可以直接用 `node:fs` 读取生成的 HTML 并断言内容，例如确认 `dist-public/about/index.html` 包含页面文字且没有引用 `/client/islands/` 脚本。动态 GET 响应也可以用同一个构建后的处理器检查（`await call(new Request('https://app.example/edit?total=50'))`）。

### 禁用 JavaScript 测试与自定义元素验证

在禁用 JavaScript 的浏览器自动化上下文里，才能验证真正的无 JS 契约：服务端 HTML 与 DSD 可见、原生表单可提交、不依赖任何脚本。如果项目加了 Playwright，最小测试大致如下：

```ts
// tests/guestbook.browser.spec.ts (Playwright)
import { test, expect } from '@playwright/test';

test('native form and DSD work without JavaScript', async ({ browser }) => {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    baseURL: 'http://127.0.0.1:4173',
  });
  const page = await context.newPage();
  await page.goto('/edit');
  await expect(page.getByLabel('Quantity (1 to 3)')).toBeVisible();
  await expect(page.locator('quote-estimator').locator('output')).toContainText('$25');
  await page.getByLabel('Quantity (1 to 3)').fill('2');
  await page.getByRole('button', { name: 'Calculate quote' }).click();
  await expect(page).toHaveURL(/\/edit\?total=50$/);
  await context.close();
});
```

Playwright 的 locator 会穿透开放 shadow root，因此能找到 `quote-estimator output` 和页面里的 label；封闭 shadow root 则按设计对脚本隐藏 `shadowRoot`。DSD 内容在 shadow 树里是真实 DOM，因此在水合之前就可见。

开启 JavaScript 后，再验证自定义元素的注册、水合与响应式更新：

```ts
// tests/island.browser.spec.ts (Playwright)
import { test, expect } from '@playwright/test';

test('island hydrates and updates its DSD content', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => customElements.get('quote-estimator') !== undefined);
  const estimator = page.locator('quote-estimator');
  await expect(estimator.locator('output')).toContainText('1 × 25 = $25');
  await estimator.getByRole('button', { name: 'Increase quantity' }).click();
  await expect(estimator.locator('output')).toContainText('2 × 25 = $50');
});
```

不打开浏览器也可以断言服务端输出的 DSD 标记：读取 `dist-public/index.html`，检查是否存在 `<template shadowrootmode="open">`（或 `"closed"`）以及预期的初始文本。检查 `customElements.get('my-counter')` 可验证注册；需要等待延迟加载的交互岛分块时用 `customElements.whenDefined('my-counter')`。对于封闭 shadow root 模式，请断言视觉输出与 `::part()` 样式，不要读取 `element.shadowRoot`（设计上它就是 `null`）。浏览器测试请针对生产构建运行（`npm run build && npm start`），这样验证的就是实际要部署的产物。
