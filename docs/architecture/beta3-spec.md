---
status: locked
topic: Beta 3 locked architecture specification (Single Source of Truth)
summary: Locked 1.0.0-beta.3 specification; D1-D8 govern spec drafts, migration table and ADR-0205. Implementation checkpoints and release authorization remain separate.
---

> **治理标注（Checkpoint 0，2026-12-27）**：本文件是 Beta 3 的
> **Single Source of Truth（锁稿）**。`docs/spec/01`–`05`、
> [能力迁移与唯一所有者表](./beta3-capability-migration.md) 与
> [ADR-0205](../adr/ADR-0205-beta3-three-package-topology.md) 均以本文件为准；
> 冲突时以本文件 D1–D8 为准并回修冲突文档，不得反向改锁稿迁就旧文档。
> 锁稿锁定的是目标契约与检查点顺序（D8），不等于已实现、已合并或已获发布授权：
> PR #1948 仍为 Draft，未经作者明确批准不得合并、发布或 force-push。
> 选址理由：与既有 `beta3-*` 架构文档同目录、由架构索引统一入口，避免新建
> `docs/beta3/` 孤岛目录造成第二套索引。

# openElement `1.0.0-beta.3` 完整架构规范与执行手册

> **状态**：锁稿（Single Source of Truth）
> **分支与 PR**：PR #1948（Draft，`feat/beta3-runtime-and-package-line`，未合并、未发布）
> **日期**：2026-12-27
> **适用范围**：`1.0.0-beta.3` 主框架重构、Phase 2 `oros` / `oros-site` 重写、Phase 3 双语官网 `www/` 重建

---

## 一、核心定位与产品哲学

**openElement 是一个 TSX 兼容的编译器优先全栈框架，同时做到 agent friendly、类型安全与默认零 JS。**

- **TSX 是过桥拆桥的 bridge**：写作时借标准 TSX 的熟悉度与类型系统；编译后拆除脚手架，产物回到标准 HTML 与标准 Custom Elements。
- **支持 TSX 不等于兼容 React 运行时**：无 Virtual DOM，不支持 React hooks（`useState` / `useEffect` / 依赖数组）；写进来编译器直接报错并指路信号。
- **编译器是橡皮擦**：价值不在把 JSX 翻译成什么，而在证明什么可以删掉——证明静态则擦除 JS，推导活/静边界则作者无需手动划 `islands/`，输出构建账本则每页 JS 成本可验证。
- **第一天只教三件事**：**路由、组件、表单**。深度能力（DSD、Shadow DOM、`defineElement`、Lit 生态渲染器、Oros、预编译 ABI）全部退居第二层。

### 卖点排序与生态位

1. **低退出成本（双层真实保障）**：
   - **部署产物层**：静态/内容站点产物是零运行时锁定的标准 HTML，站点可独立长期运行；
   - **源码层**：组件写标准 TSX + 极薄信号，服务端写标准 WinterCG `Request`/`Response` + 原生 HTML 表单，设计系统产出标准 Custom Elements，未来迁出成本极低。
2. **默认零 JS**：静态页生产响应不发送可执行客户端脚本（`0 B JS`）。
3. **标准标签与 DSD SSR**：按需切入原生 Declarative Shadow DOM，服务设计系统与微前端。
4. **冻结的表单语义**：内置 PRG 303、422 回显、同源 CSRF 防护与渐进增强。
5. **边缘全栈**：标准 WinterCG 交付。

**目标楔子**：① 已有 Web Components 资产、需要文档/内容/边缘全栈能力的团队；② 认可零 JS islands 路线、希望摆脱特定运行时或组件模型绑定的 Fresh 迁移用户（致敬与继承，不硬抢客）。

---

## 二、不可动摇的 8 项架构裁决

| 编号 | 裁决项 | 最终锁定口径 |
|---|---|---|
| **D1** | 语法边界与“去方言” | **诚实划界**：纯工具函数、模块级函数与无状态逻辑不设限；组件体内涉及响应式状态的控制流受可验证子集硬约束（`OE-GRAMMAR-*`），绝不宣称“任意命令式 React 代码照单全收”。 |
| **D2** | 逃生舱 API | **零兼容债，唯一 `defineElement`**：最终 Beta 3 彻底删除 `definePage`、`defineIslandConfig`、`defineConfig`、`openPipeline`，全仓第二层逃生舱唯一收口为 `defineElement(Comp, options)`。当前候选已删除全部四项：`defineIslandConfig` 由纯对象 `export const openElement = { ... }` sidecar 取代；`definePage` 作者 API 已删除，页面唯一作者形态是 direct function page（`export default function Page` + 命名 `head`/`render`/`loader`/`action`/`actions`/`staticPaths`/`middleware`），内部 transform 使用非作者的 `@openelement/router/internal/page` descriptor helper。 |
| **D3** | 中间件位置 | **彻底删除嵌套 `routes/_middleware.ts`**：全仓统一为单一全局 `app/middleware.ts` + 路由文件显式导出 `export const middleware = [...]`。 |
| **D4** | 静态页与中间件安全护栏 | **编译期拦截 + 响应头分离**：`render = 'static'` 路由若显式挂了 `middleware` 直接编译报错（提示切 `render = 'dynamic'`）；静态页安全头/CSP 在构建期分离输出为平台 `_headers` 或静态服务统一响应头，禁止安全基线静默失效。 |
| **D5** | 表单渐进增强入口 | **`<Form>` 为唯一公开 API**：文档、类型与多动作编译校验全部围绕 `<Form>`；`data-open-enhance` 降级为内部渲染的 wire 属性。 |
| **D6** | `wintercg.ts` 内部 Hono | **Beta 3 保留内部 Hono 封装**：默认面对外严格暴露纯 WinterCG 门面，保证零 Hono 类型泄漏、默认模板/应用 `package.json` 不依赖 Hono；`@openelement/router/hono` 仅作为应用自有 Hono app 的显式 opt-in adapter 保留，`--http=hono` 是唯一声明 Hono 的显式模式；未来 1.0 前可在不破坏公开 API 下随时内部替换。 |
| **D7** | Light DOM 活组件宿主 | **锁定独立自主 Custom Element 标签**：如 `<oe-counter>` 或确定性短标签，直接复用浏览器原生 `customElements.define` / `whenDefined` 升级，彻底放弃 `<oe-c is="...">` 统一宿主方案。 |
| **D8** | PR #1948 推进策略 | **单分支分检查点闭环**：在 PR #1948 内按 Checkpoint 0 → 3 顺序推进，强制“先清 18 个失败跑绿托管 CI 打回滚点 → 再跑原型与 Oros 切片 → 最后执行大删除轮次”。 |

---

## 三、包拓扑与对外公开面（三包收口）

对外公开包收口为 **3 个**，职责严格隔离、零重复 re-export：

| 公开包 | 核心职责 | 公开 `exports` 入口 |
|---|---|---|
| **`@openelement/element`** | 原生编译引擎、信号、生命周期、WCCG Context、`defineElement`、HTML 渲染 | `.`、`./html`、`./vite`、`./package`、`./jsx-runtime`、`./jsx-dev-runtime`，另加 types-only `./css-modules` |
| **`@openelement/router`** | 路由、HTTP 原语、表单、中间件、Vite 全栈编排，以及可选 Lit WC 生态兼容渲染器 | `.`、`./vite`、`./client`、`./http`、`./middleware`、`./lit`、`./lit/hydrate`，另加 compiler-free `./vite/http` 与显式 opt-in Hono adapter `./hono` |
| **`@openelement/create`** | 脚手架 CLI（`npm create @openelement`） | 仅 `bin`，零库子路径导出 |

### 包边界与打包铁律
1. **单向依赖**：`@openelement/router` 单向依赖 `@openelement/element`，严禁循环依赖。
2. **私有包内嵌**：`_compiler` 与 `_protocol` 转为 workspace 私有包（`"private": true`），内嵌打包进 `@openelement/element`；公开 `.d.ts` 必须完成类型闭包，仓外独立安装 tarball 后零 `workspace:*` 或未发布包引用。
3. **三项 TypeScript 指标独立核算**：严格区分“浏览器零 TS 代码”、“用户安装包依赖面”与“公开接口快照零 TS 类型泄漏”。
4. **渲染引擎定位**：**Element** 为默认原生编译引擎（0 B 静态擦除、自主标签、原生 DSD）；**Lit** 为可选 WC 生态兼容渲染器（非默认开启，可选 peer 依赖，接住已有 Lit / Web Awesome 生态团队）。
5. **删除 `@openelement/ui`**：P5 已停发且确认无历史用户，源码与活跃引用彻底清理（历史保留在 Git）；核心能力已迁入测试 fixture 或退役。
6. **快照预算定位**：`public-interface-snapshot.json` 仅存作者公开入口（记录 shape 哈希与逐符号摘要），当前 **≤ 60 kB 参考量级**；`./internal/*` 内部 ABI 单独记录在 `docs/release/internal-abi-snapshot.json`，两者同源生成、分别校验，作为审查参考信号而非架构正确性硬门槛。

---

## 四、目录约定与路由执法规范

### 1. 标准目录树（Day 1 最小模板）

```text
my-app/
├── app/
│   ├── routes/
│   │   ├── _layout.tsx        # 保留名之一（支持按目录嵌套）
│   │   ├── _error.tsx         # 保留名之二（就近向上捕获）
│   │   ├── index.tsx          # /
│   │   ├── about.tsx          # /about
│   │   ├── posts/
│   │   │   ├── index.tsx      # /posts
│   │   │   ├── [id].tsx       # /posts/:id
│   │   │   ├── [...slug].tsx  # /posts/*
│   │   │   └── _layout.tsx    # 嵌套布局
│   │   └── api/
│   │       └── posts.ts       # API 端点：/api/posts
│   ├── components/            # 唯一组件目录（无 islands/）
│   │   ├── post-card.tsx      # 纯静态 -> 0 B JS，无宿主标签
│   │   ├── counter.tsx        # 自动判活 -> 自主 CE 标签（默认 Light DOM）
│   │   └── counter.css        # 显式 import './counter.css'
│   ├── styles/
│   │   └── theme.css          # 全局 CSS 变量与基础样式
│   └── middleware.ts          # 可选：唯一全局 WinterCG 中间件
├── index.html                 # 可选：覆盖内置文档壳（标准 Vite 管线）
├── public/                    # Vite 标准静态资源
├── vite.config.ts             # Vite 插件入口：openElement({...})
└── package.json
```

### 2. 文件身份、冲突与迁移执法

| 路径规则 | 身份与导出要求 | 违规诊断 |
|---|---|---|
| `app/routes/**/[^_]*.tsx` | 页面路由：必须 `export default`；可选 `loader`、`action`、`actions`、`head`、`middleware`、`render`、`staticPaths` | `OE-ROUTE-001`（缺默认导出或近似拼写）；同时导出 `action` 与 `actions` 报 `OE-ROUTE-002` |
| `app/routes/**/[^_]*.ts` | API 路由：必须导出至少一个大写 HTTP 方法（`GET`/`POST`/`PUT`/`PATCH`/`DELETE`/`HEAD`/`OPTIONS`） | `OE-ROUTE-003`（提示改 `_xxx.ts` 或移出 `routes/`；小写 `get`/`post` 直接提示大写） |
| `app/routes/**/_layout.tsx` | 嵌套布局：必须 `export default` 接收 `{ children }` | `OE-ROUTE-001`（缺默认导出，与页面共用缺省导出码）；未发现 `children` 引用发可解释警告 + Dev 运行时检查（不强行做编译期控制流证明） |
| `app/routes/**/_error.tsx` | 错误边界：必须 `export default` 接收 `ErrorBoundaryProps`（`{ status, error }`）；可带 `head` | `OE-ROUTE-005`（缺失或无效默认导出/参数形态） |
| 同路径 `.tsx` 与 `.ts` 共存 | 禁止（如 `posts.tsx` 与 `posts.ts`） | `OE-ROUTE-006`（页面表单提交请用 `.tsx` 的 `loader` + `action`） |
| `routes/**/_app.tsx`、`_middleware.ts`、`_404.tsx`、`_500.tsx` | 历史/Fresh 命名拦截 | `OE-MIGRATE-001`（`_app` → `index.html`；`_middleware` → `app/middleware.ts` 或 `export const middleware`；`_404`/`_500` → `_error.tsx`） |
| `app/islands/**` | 旧目录拦截 | `OE-MIGRATE-002`（提示移入 `app/components/`） |
| `app/routes/**/_*`（其余） | 用户私有文件/目录 | 编译器 100% 忽略 |

### 3. 路由运行时刚性契约

1. **匹配优先级**：`静态字面量 > 动态参数 [id] > 通配符 [...slug]`；同级歧义编译期报错。
2. **错误捕获范围**：`_error.tsx` 就近向上捕获页面/loader/action/render 失败，状态 500 并继续套用该路由匹配的 layouts/renderers；子目录 `_layout.tsx` 自身抛错交由严格祖先的 `_error.tsx`（同目录 `_error.tsx` 跳过），根 `_layout.tsx` 崩溃或 `_error.tsx` 自身失败由框架内置最小 HTML 500 页兜底；redirect、notFound、3xx Response 与 fetch JSON action 通道优先，不进入 HTML 错误边界。
3. **SSG 动态参数**：默认 `render = 'static'` 的动态路由必须导出 `staticPaths(): Promise<Record<string, string>[]>`，缺失则报 `OE-ROUTE-007` 并提示补齐或切 `render = 'dynamic'`；`staticPaths()` 返回重复参数集报 `OE-ROUTE-008`。
4. **静态 GET + 动态 POST**：允许 `render = 'static'` 路由同时导出 `action`（GET 静态、POST 服务端执行）；纯静态托管目标遇到带 `action` 的路由时编译报错。
5. **多动作表单**：`?/actionName` 仅解析查询串首个空值键；`<Form action="?/remove">` 为静态字面量时编译期校验 `actions.remove` 存在，动态表达式降级为运行时校验并返回 `400/404`。
6. **原生 HTTP 语义**：`HEAD` 自动复用 `GET` 并剥离响应体；`OPTIONS` 返回 `Allow`；未实现方法返回 `405 Method Not Allowed` + `Allow`。
7. **中间件与 CSRF**：
   - 执行链：`app/middleware.ts` → 路由 `export const middleware = [...]` → handler。
   - 静态路由显式挂 `middleware` 编译报错（D4）；静态页安全头/CSP 通过 `_headers` 或静态服务层统一输出。
   - CSRF 默认统一覆盖所有非 `GET`/`HEAD`/`OPTIONS` 的页面 `action` 与 `/api/*` 写请求：拒绝 `Origin: null`；缺 `Origin` 时回退校验 `Sec-Fetch-Site` / `Referer`，均缺失则拒绝；支持可信代理头规范化、Webhook/API 白名单豁免与显式 `csrf: false`。
8. **控制导出**：`render` 是构建期控制导出，必须在路由模块本地声明（`export const render = 'static' | 'dynamic'`）；从其他模块 named re-export（含别名）报带位置的 `OE-ROUTE-010`，`head` 仍可 re-export，`export *` 不参与 `render` 解析。静态页显式导出 `middleware` 报 `OE-ROUTE-009`。

---

## 五、编译器：可验证子集与两层活/静推导

### 1. 无状态编译管线
单一纯函数入口，严禁进程级全局可变诊断缓存：
`TSX Source -> Parser & Validator -> ComponentIR -> { ssrCode, clientCode?, ledgerEntry, diagnostics }`

### 2. 诚实的语法子集边界（D1）
- **放开范围**：组件外/内的纯工具函数、模块级普通函数与无状态逻辑允许完整命令式 JS（`if`、循环、早返回）。
- **约束范围（仅限组件体内涉及响应式状态的控制流）**：
  - `OE-GRAMMAR-001`：响应式状态上禁止条件提前 `return`（提示改为 JSX 三元/`&&`）。
  - `OE-GRAMMAR-002`：禁止模板读取可变 `let` 重赋值（提示改用 `signal()` / `computed()`）。
  - `OE-GRAMMAR-003`：`.map()` 缺 `key` 报错；使用数组 `index` 作为 `key` 发“疑似不稳定 key”警告。
  - `OE-SECURITY-001`：向 `html={...}` 传入非 `TrustedHtml` 或向 URL 槽位传入静态危险协议（`javascript:`/`vbscript:`）；动态 URL 槽位由运行时唯一安全谓词兜底。
  - React hooks（`useState`/`useEffect` 等）：编译报错并指路信号。
- **Setup 执行边界**：`effect` / `onConnect` / `onDispose` 仅客户端运行，SSR 静默跳过；所有编译报错强制附带准确 Source Map 映射行列号及 `{ code, loc, reason, fix }` 四元组。

### 3. 两层活/静推导规则
1. **文件内分析**：检测本地响应式/生命周期原语、JSX 客户端事件、`defineElement(..., { island: true })`。
   - 保持“调用 `signal()` 即判活”铁律，不做跨闭包写入逃逸分析；只读信号仅在 Dev 阶段发提示警告。
2. **模块边界分析**：读取被导入组件的编译元数据/manifest，确定其活/静身份、根模式与 props 序列化契约。遇到无法静态证明的外部调用，明确报错或要求显式 `defineElement(..., { island: true })`，绝不静默判静。
3. **序列化边界（`OE-ISLAND-001`）**：
   - 允许：基础类型、纯对象、数组、`Date`、`URL`。
   - 明确规则并校验：`undefined`、`NaN`、`Infinity`、`Map`/`Set`、`toJSON()`、自定义类实例、函数、`Symbol`、`BigInt`、循环引用；配套运行时兜底。
   - Dev 期单组件序列化 props > `16 kB` 打印警告。

### 4. 构建账本（`dist/oe-ledger.json`）
每次生产构建输出结构化账本并接入 `budgets` CI 门禁，分别计量：
- 共享运行时基座 gzip 体积；
- 每路由的 `render` 模式、HTML raw/gzip 体积、DOM 节点数、整页可达客户端 JS 闭包；
- 每个活组件的 `file`、`reason`（精确行号）、`hydrate`、`root`、`propsBytes`、`chunkGzipBytes`。

---

## 六、运行时、生产自愈与 DSD 样式契约

### 1. 运行时体积与自主标签（D7）
- **共享核心运行时**：目标 **4–6 kB gzip 上限**；`ElementInternals` 表单桥、WCCG Context、`Form` 增强按需 tree-shake。
- **实测基线与差异（当前 `www` 生产构建，`OE_RUNTIME_MESSAGES=false` + `clientBundle: true`，`www/dist-public/client/islands/`）**：共享运行时闭包现为 `element-runtime`（**15,422 B raw / 5,988 B gzip -9**）+ `element-bootstrap`（**1,053 B raw / 614 B gzip -9**）+ `document-shared`（**7,420 B raw / 3,205 B gzip -9**），共 **23,895 B raw / 9,271 B gzip -9（合并）**、逐文件 gzip 合计 9,807 B；相比 Slice 3 基线（`shell-class` 26,379 raw / 9,227 gzip、共享闭包 44,211 raw / 15,537 merged gzip、逐文件 16,681 B）减少 20,316 B raw（-46.0%）与 6,266 B merged gzip（-40.3%，逐文件 -6,874 B / -41.2%）。`element-runtime` 与各 Element 岛 chunk 中 `attachInternals` / `ElementInternals` / `formAssociated` / `context` / `MutationObserver` / `adoptedStyleSheets` / `CompiledStyleScope` / `themeHosts` / `trustedHtml` / `OEIR_SHELL_PROP_SEED_MISMATCH` / `lightSsrProducerWithoutRows` / `ssrPropertyOnlyNames` 均为 **0 处**；生产主路径不加载 claim recovery，`claim-recovery` 拆为独立按需 chunk（4,121 B raw / 1,745 B gzip -9），仅首次 connected 的可恢复中间位置 mismatch 才动态 `import()` 并上报恢复遥测，根位置/根前导或尾部额外节点/重连/嵌套 region 一律 fail closed 且绝不请求该 chunk；dev、非 `clientBundle` 与 `createGeneratedElementClass` 保留同步 recovery。Element 岛 chunk：`oe-hero-island` **9,169 B raw / 3,845 B gzip（closure 25,644 / 10,447）**、`oe-quote-lane` **7,267 / 3,116（closure 23,742 / 9,718）**、`oe-xray-tabs` 9,049 / 3,614（closure 25,677 / 10,357）；`client` entry 1,336 / 719，`activate` 159 / 153；Lit lane 为 `lit` 14,071 / 5,054、`lit-hydrate` 13,155 / 5,363 与入口 chunk 126 / 121（**closure 27,352 raw / 10,538 gzip**）。首页初始 JS 为 **38,626 B raw / 15,580 B gzip -9**（`homepageJs` 总计 56,844 / 23,039，含 `load` 策略首屏岛 18,218 / 7,459）；Element lane 闭包 **23,742 B raw / 9,718 B gzip -9**，Shadow DSD `oe-hero-island` 闭包 **25,644 B raw / 10,447 B gzip -9**，两条 Element 路径以及 `oe-xray-tabs` 闭包（25,677 / 10,357）均低于 Lit lane 27,352 raw / 10,538 gzip（Light DOM lane raw 少 3,610 B、gzip 少 820 B，为 Lit gzip 的 0.92×）。剩余共享壳仍承载 Beta 3 生产必需的最小水合结构校验与自愈、signal 调度、实例台账以及文档调度服务，共享闭包逐文件 gzip 合计 9,807 B、合并 9,271 B，**仍高于 4–6 kB 目标**（`element-runtime` 单块 5,988 B 已低于 6 kB）；按 `design-principles.md` 的 **comply or explain** 如实记录为已知预算偏差，后续拆分共享壳时必须重新计量并收敛此预算。
- **自主标签**：活组件输出独立自主 Custom Element 标签（如 `<oe-counter>`），Light DOM 宿主默认 `display: contents`，直接复用浏览器原生 `customElements.define` 升级；静态组件无宿主标签、0 B JS。
- **水合前交互与降级**：保留早期点击捕获回放机制，确保原生表单与链接在 JS 到达前始终可用；缺 `requestIdleCallback` 自动回退 `setTimeout`。

### 2. 生产水合自愈（三层策略）
1. **Prod 最小结构校验（必须保留）**：保留确保绑定目标正确的最小锚点/标签身份校验，杜绝翻译插件/密码管理器插入节点后静默绑错事件或写错文本。
2. **Dev 完整断言**：完整属性、命名空间与结构诊断包进 `if (import.meta.env.DEV)`，生产构建 tree-shake 清除。
3. **安全恢复路径**：检出错位后，按序执行 `scope.dispose()` 清理半成品订阅与嵌套子组件 → 优先局部恢复 → 必要时重挂载并尽力保留宿主内活动表单草稿、焦点与选区；`closed` Shadow Root 通过内部引用恢复；上报完整 `RuntimeErrorEvent` 遥测。恢复边界（内部容错，非公共 API）见 [03 运行时与水合](../spec/03-runtime-and-hydration.md)：仅首次 connected 的中间位置 `element-tag` mismatch 可恢复；`/0` 根位置、根开头/尾部额外节点、重连与嵌套 region 一律 fail closed。

### 3. Light DOM 与 DSD / Tailwind v4
- **普通业务（默认 Light DOM）**：显式 `import './counter.css'`；Tailwind v4 直接使用官方 `@tailwindcss/vite`，编译器零 PostCSS / 候选扫描代码。
- **设计系统 / 微前端（`defineElement(Component, { root: 'shadow' })`）**：
  - **候选方案（待 Checkpoint 2 三引擎原型实测定案）**：宿主引入含 `@property` 注册的 token 样式 + Vite 生成的共享样式资源 URL 预加载，DSD 内 `<link rel="stylesheet">` 外链引用且永不内联、多组件去重；实测覆盖 SSR 首绘、冷缓存、慢网、动态挂载、子路径部署（如 `/docs/`）与严格 CSP。
  - **表单与无 JS 边界**：静态 DSD `0 B JS` 仅保证纯展示组件；**无 JS 原生表单提交仅保证 Light DOM 成立**，Shadow Root 内自定义输入控件（如 `OpenInput`）依赖客户端升级与完整 `ElementInternals` 生命周期（`setFormValue`、`required`、`reset`、`disabled`、状态恢复）。
  - 公开样式协议包含 `::part`、CSS Custom Properties 与原生 `<slot>`。

### 4. 运行环境底线与组件包 ABI
- **Node.js**：含 Vite 8 工具链的包声明 `engines.node: ">=22.12.0"`；服务端路由初始化前统一执行 `URLPattern` polyfill；`./client` 零 polyfill（原生 Navigation API + `hash` 模式，无 History API 回退）；MPA 页面对 Navigation API 做特性检测渐进增强。
- **组件包 ABI**：TSX 源码包为默认；预编译包采用 `abiVersion: 1` + SemVer 范围校验，**Beta 期显式覆盖 prerelease 范围**（如 `>=1.0.0-beta.3 <1.0.0`），并同步验证生成 helper、HTML marker 与 manifest schema。

---

## 七、双核心公开 API 精确签名终稿

### 1. `@openelement/element`

#### `.`（主入口）
```ts
export type RootMode = 'light' | 'shadow' | 'closed';

// 编译期品牌 + 运行时 WeakSet 身份校验（信任声明，非消毒器；跨 JSON 不自动恢复）
export type TrustedHtml = { readonly __trustedHtml: unique symbol; readonly html: string };

// --- Day 1 ---
export interface ReadonlySignal<T> {
  readonly value: T;
  subscribe(fn: (value: T) => void): () => void;
}
export interface WritableSignal<T> extends ReadonlySignal<T> {
  value: T;
}
export function signal<T>(initialValue: T): WritableSignal<T>;
export function computed<T>(fn: () => T): ReadonlySignal<T>;
export function effect(fn: () => void | (() => void)): () => void;
export function trustedHtml(html: string): TrustedHtml;

// --- Day 100: 响应式进阶 ---
export function batch<T>(fn: () => T): T;
export function untrack<T>(fn: () => T): T;

// --- Day 100: 生命周期与宿主 ---
export interface LifecycleEnv {
  readonly host: HTMLElement;
  readonly signal: AbortSignal;
  readonly states: CustomStateSet;
}
export function onConnect(cb: (env: LifecycleEnv) => void | (() => void)): void;
export function onDispose(cb: (env: LifecycleEnv) => void): void;
export function onError(cb: (env: LifecycleEnv & { readonly error: unknown }) => void): void;
export function onPropertyChange(
  cb: (event: LifecycleEnv & { readonly name: string; readonly value: unknown }) => void
): void;
export function useHost(): HTMLElement;
export interface EmitOptions {
  readonly bubbles?: boolean;
  readonly composed?: boolean;
  readonly cancelable?: boolean;
}
export function emit<T = undefined>(name: string, detail?: T, options?: EmitOptions): boolean;
export function ref<T extends Element = Element>(
  cb?: (el: T | null) => void | (() => void)
): ((el: Element | null) => void) & { readonly current: T | null };

// --- Day 100: WCCG Context（支持显式 symbol / Symbol.for 跨副本共享） ---
export interface Context<T> {
  readonly key: symbol;
  readonly defaultValue: T;
}
export function createContext<T>(key: symbol, defaultValue: T): Context<T>;
export function provideContext<T>(context: Context<T>, read: () => T): void;
export function useContext<T>(context: Context<T>): ReadonlySignal<T>;
// 面向外部非 OE Custom Element 的命令式挂接低阶原语（不与 provideContext 撞名）
export function attachContextProvider<T>(host: HTMLElement, context: Context<T>, value: T): () => void;

// --- Day 100: 唯一逃生舱 defineElement ---
export interface ElementPropertyOption {
  attribute?: string | false;
  reflect?: boolean;
}
export interface DefineElementOptions<P extends Record<string, unknown> = Record<string, unknown>> {
  tag?: string;
  root?: RootMode;
  formAssociated?: boolean;
  island?: boolean;
  props?: Partial<Record<keyof P, ElementPropertyOption>>;
}
export type DefinedElementComponent<P extends Record<string, unknown>> = ((props: P) => JSX.Element) & {
  readonly __oeDefinedElement: unique symbol;
};
export function defineElement<P extends Record<string, unknown>>(
  component: (props: P) => JSX.Element,
  options: DefineElementOptions<P>
): DefinedElementComponent<P>;
```

独立 `defineElement` 的公开类型不包含 `styles`：standalone 不接受 `styles` 字段（即使空数组 `[]`），未类型化的 JS 显式传入任意 `styles` 字面量都会在构建期以 `OEIR_DEFINED_ELEMENT_STYLES_UNSUPPORTED` fail closed，而不是静默忽略。`styles` 仅属于 Router `openElement` sidecar；独立项目请在组件模块显式 `import './component.css'`，或使用平台 CSS（`::part()`、CSS custom properties）。

TypeScript 基础类型 props（`string`、`number`、`boolean`）自动推导为响应式 kebab-case 属性，缺省值为类型零值或函数参数默认值；`defineElement` 的 `props` 与 Router sidecar 的 `openElement.properties` 只在覆盖默认值、`reflect: true`、`attribute: false`、自定义属性名或声明非基础类型 props 时填写。编译组件顶层的 `effect(fn)` 自动限定在连接期（SSR 跳过、连接启动、断开清理、重连重启），`onConnect` 保留用于命令式宿主设置与 DOM 监听器；`emit(name, detail?, options?)` 降级为宿主上的原生 `CustomEvent`（默认 `bubbles: true, composed: true`，`EmitOptions` 可覆盖），返回 `dispatchEvent` 布尔结果且不引入共享运行时 helper。

独立 `defineElement` 产物本身就是活的 custom element；`island` 作为显式存活标记被接受，但不改变独立路径的产物策略。Router 应用用 `openElement` sidecar 的 `hydrate` 字段声明交付策略：`load`、`idle`、`visible`、`only`、`none`；Router 的 `IslandDeliveryStrategy` 另加 `media`，由 sidecar 的 `media` 字段/查询给出。Element 根入口不导出 `HydrationStrategy`/`HYDRATION_STRATEGIES`，JSX 类型不承载 `hydrate`。

```ts
// --- 错误遥测 ---
export interface RuntimeErrorEvent {
  readonly code: string;
  readonly phase: 'ssr' | 'claim' | 'mount' | 'update' | 'navigation';
  readonly message: string;
  readonly cause?: unknown;
  readonly recoverable: boolean;
}
export function setErrorTelemetryHook(hook: (error: RuntimeErrorEvent) => void): () => void;
```

#### 其余子路径
- **`@openelement/element/html`**：`renderToString`、`wrapInDocument`、`escapeHtml`、`escapeAttr`，以及生成模板内部 ABI `__h`/`__t`（非作者 API；`__h` 的 children 为已序列化 HTML、`innerHTML` 仅接受 `trustedHtml` 品牌，`__t` 转义文本）
- **`@openelement/element/vite`**：`element(options?)`
- **`@openelement/element/package`**：`buildComponentPackage({ root, outDir, tsconfig? })`
- **`@openelement/element/jsx-runtime`** & **`./jsx-dev-runtime`**：JSX 类型（不承载 `hydrate`；交付策略仅由 Router `openElement` sidecar 声明）

### 2. `@openelement/router`

#### `.`（全栈应用主入口）
```ts
export interface RouteRequestContext<Env = Record<string, unknown>> {
  readonly request: Request;
  readonly url: URL;
  readonly params: Record<string, string>;
  readonly searchParams: URLSearchParams;
  readonly env: Env;
  readonly platform?: unknown;
}
export interface LoaderContext<Env = Record<string, unknown>> extends RouteRequestContext<Env> {
  readonly locale: string;
  readonly responseHeaders: Headers;
}
export interface ActionContext<Env = Record<string, unknown>> extends LoaderContext<Env> {
  readonly formData: FormData;
}

export interface ActionFailure<T = unknown> {
  readonly __oeFailure: true;
  readonly status: number;
  readonly data: T;
}

export type LoaderData<L> = L extends (...args: never[]) => infer R
  ? Exclude<Awaited<R>, Response>
  : undefined;

type SingleActionData<F> = F extends (...args: any[]) => infer R
  ? Exclude<Awaited<R>, Response> extends infer V
    ? V extends ActionFailure<infer D> ? D : V
    : never
  : never;

export type ActionData<A> = A extends (...args: any[]) => any
  ? SingleActionData<A>
  : A extends Record<string, (...args: any[]) => any>
    ? { [K in keyof A]: SingleActionData<A[K]> }[keyof A]
    : undefined;

export interface PageProps<L = unknown, A = unknown> {
  readonly data: LoaderData<L>;
  readonly actionData: ActionData<A> | undefined;
  readonly params: Record<string, string>;
  readonly locale: string;
}

export function redirect(location: string | URL, status?: 301 | 302 | 303 | 307 | 308): Response;
export function fail<T>(status: number, data: T): ActionFailure<T>;
export function notFound(message?: string): never;
export function json<T>(data: T, init?: ResponseInit): Response;

export interface FormProps {
  method?: 'get' | 'post';
  action?: string;
  enctype?: string;
  enhance?: boolean;
  class?: string;
  children?: unknown;
}
export function Form(props: FormProps): JSX.Element;

export interface PageHead {
  lang?: string;
  title?: string;
  description?: string;
  meta?: readonly Record<string, string | number | boolean>[];
  canonical?: string;
  alternates?: readonly { href: string; hreflang?: string }[];
  structuredData?: readonly Record<string, unknown>[];
  dangerouslyHeadFragments?: string[];
}
```

#### `./vite`（配置入口与 `OpenElementAdapter`）
```ts
export interface VirtualRouteDecl {
  readonly path: string;
  readonly moduleId: string;
  readonly render?: 'static' | 'dynamic';
}

export interface OpenElementAdapter {
  readonly name: string;
  readonly enforce?: 'pre' | 'post';
  vitePlugins?(): Plugin[];
  virtualRoutes?(ctx: AdapterContext): Promise<VirtualRouteDecl[]> | VirtualRouteDecl[];
  staticPaths?(routePath: string, ctx: AdapterContext): Promise<Record<string, string>[]> | Record<string, string>[];
  transformHead?(head: PageHead, ctx: RouteHeadContext): PageHead;
  onBuildComplete?(ledger: Readonly<BuildLedger>, outDir: string): Promise<void> | void;
}

export interface OpenElementOptions {
  renderer?: 'native';
  dirs?: { routes?: string; islands?: string; components?: string };
  routesDir?: string;
  islandsDir?: string;
  componentsDir?: string;
  layout?: false | 'default' | { import: string; props?: Record<string, unknown>; tagName?: string };
  layouts?: Record<string, false | 'default' | { tagName: string; import: string; props?: Record<string, unknown> }>;
  packageIslands?: string[] | 'auto' | 'manual';
  head?: {
    title?: string;
    description?: string;
    lang?: string;
    favicon?: string;
    ogImage?: string;
    stylesheets?: string[];
    scripts?: readonly { src: string; defer?: boolean; crossOrigin?: string; integrity?: string; injectsIslands?: boolean }[];
  };
  styles?: { tokens?: string };
  i18n?: { locales: readonly string[]; defaultLocale?: string };
  viewTransition?: boolean;
  tailwind?: boolean | { theme?: string[] };
  speculation?: boolean | 'headers' | {
    eagerness?: 'conservative' | 'moderate' | 'immediate';
    prefetch?: readonly string[];
    prerender?: readonly string[];
    exclude?: readonly string[];
  };
  build?: { outDir?: string; manifestBudget?: Record<string, number> };
  middleware?: {
    cors?: boolean;
    corsOrigin?: string | string[];
    corsOriginModule?: string;
    requestId?: boolean;
    logger?: boolean;
    securityHeaders?: boolean;
    csp?: { policy?: string; nonce?: boolean; reportOnly?: boolean };
    use?: string[];
  };
  csrf?: false | { allowedOrigins?: readonly string[] };
  ssg?: { dynamicRouteFailure?: 'fail' | 'warn' };
  budgets?: { islandKB?: number; pageKB?: number; totalJsKB?: number };
  ledger?: boolean | string;
  adapters?: readonly OpenElementAdapter[];
  criticalAssets?: Record<string, unknown>;
  island?: { upgradeStrategy?: 'load' | 'idle' | 'visible' | 'only' | 'none' };
  ssr?: { noExternal?: (string | RegExp)[] };
}

export function openElement(options?: OpenElementOptions): Plugin[];
```

#### 其余 7 个子路径
- **`@openelement/router/client`**：`createRouter`、`matchRoute`、`compileRouteMatcher`、`URLPatternRouter`
- **`@openelement/router/http`**：`URLPatternRouter`、`createRouteMiddleware`、`HttpHandler`、`HttpRouteRecord`、`normalizeRoutePatternForURLPattern`
- **`@openelement/router/middleware`**：`FetchMiddleware`、`composeMiddleware`、`cors`、`csp`、`securityHeaders`、`requestId`、`logger`
- **`@openelement/router/lit`** & **`./lit/hydrate`**：可选 WC 生态兼容渲染器与水合辅助
- **`@openelement/router/vite/http`**：compiler-free 的显式 HTTP 应用入口（`httpApp`）
- **`@openelement/router/hono`**：显式 opt-in Hono adapter（`toFetchHandler`、`toHonoHandler`、`createHonoAdapter`）

---

## 八、分检查点执行计划（PR #1948 → Oros → 官网）

### Phase 1：PR #1948 单分支闭环发布 `1.0.0-beta.3`（D8）

- **Checkpoint 0 — 治理切换与迁移表**
  - [x] 补齐 ≤ 2 页《能力迁移与唯一所有者表》，先立新轻门禁与候选快照 Diff，再停更 `seams.md`、将旧 ADR 标为 `superseded` 后归档（避免断链）。
  - [x] ADR-0205 定稿入仓，记录三包拓扑与破坏性收口。
- **Checkpoint 1 — 先绿再删（建立安全回滚点）**
  - [x] 清零 PR #1948 当前剩余 18 个 Node 失败测试（router/WinterCG 12 + release 工具 6）。
  - [x] 跑绿全部托管 CI（lint / test / pack / e2e / CodeQL / Cloudflare），打稳定检查点 commit。
- **Checkpoint 2 — 三包闭包、三原型与 Oros 最小切片**
  - [x] **三包闭包**：仓外独立安装 tarball 验证 typecheck、Vite 构建、独立 `./http` 运行与精确最低版 Node `22.12.x`。
  - [ ] **原型 ①（编译器）**：两层活/静推导（含别名、重导出、未知调用、不可序列化 props、`OE-ISLAND-001`）与自主标签升级。
  - [ ] **原型 ②（水合恢复）**：Prod 最小锚点校验 + 干扰节点检出 + `scope.dispose()` 清理 + 草稿/焦点/选区保留 + `closed` Shadow Root 恢复。
  - [ ] **原型 ③（DSD + Tailwind v4）**：`OpenInput`（提交/`required`/`reset`/`disabled`/无 JS 边界）+ 50 按钮样式去重，三引擎验证 `@property`、冷缓存、慢网、子路径与严格 CSP。
  - [ ] **Oros 最小垂直切片**：用候选公开 API 跑通 `Markdown/MDX → 内容索引 → 双语 SSG → 字体/CSS → 搜索活组件`，按真实需求修订并冻结 `OpenElementAdapter`。
- **Checkpoint 3 — 大删除轮次与候选总验收**
  - [x] 按迁移表执行删除轮次：彻底删除 `definePage`、`defineIslandConfig`、`openPipeline`、`defineConfig`、旧示例与停发包，使 PR 净增减转为实质删多增少。
  - [ ] **同候选绑定验收**：以同一个 commit + 发布 tarball 通过三引擎、无 JS、慢网、HMR 恢复、CSRF 全矩阵（缺失/`null` Origin、代理、`/api/*`）、最低 Node 与宿主矩阵的本地 + 托管双验收。
  - [ ] 获作者明确批准后离开 Draft、合并并发布 `1.0.0-beta.3`（严禁未经批准发布、合并、force-push 或产生付费支出）。

### Phase 2：`oros` 与 `oros-site` 全量迁移
- [x] 基于 `1.0.0-beta.3` 公开 API 重写 `oros` 为纯内容引擎（严禁导入 `@openelement/*` 内部路径）。
- [ ] 通过**独立外部项目安装 `@openelement/oros` 候选包、无 monorepo 路径别名构建双语文档站**验收，恢复 `oros-release.yml` CI。

### Phase 3：双语官网 `www/` 重建与推广闭环
- [ ] 基于新版 `oros` + `beta.3` 按 `Start / Core / Guides / Reference` 四段式重建中英双语官网（`Start` 严禁出现 DSD / ABI / T0–T3 底层词）。
- [ ] 首页指标直接读取同版本真实生产 `oe-ledger.json`；首页代码 Tab 若含 JS 如实计入，绝不虚标 `0 B`。
- [ ] 示例代码纳入 `tsc` 与打包构建校验；错误码、Reference 与 `/llms.txt` 同源自动生成；上线旧词清零 CI（允许迁移指南与 Changelog 例外）。
- [ ] 上线双语 Fresh 迁移指南，陪跑前 10 个外部生产用户，冻结新功能冲刺 `1.0`。

> **状态注（当前候选树复核）**：
> 本注描述当前工作树的已核对事实，不绑定某个历史提交 SHA；形成新提交后须重新核对。
> 当前树的事实如下：ADR-0205 已入仓；CP0 治理切换（能力迁移表、新轻门禁与
> 公开面/内部 ABI 快照分账）已落地；`@openelement/ui` 已删除，源树、测试与活跃
> 文档不再包含其导出或清单。`pnpm run check`、`node tools/repo/check-seams.ts` 与
> 接口快照检查在本树通过；公开接口快照为 16 个作者入口 / 244 symbols（27,366 B），
> 内部 ABI 快照为 12 个内部入口 / 239 symbols（177,056 B）；`check-seams.ts`
> 覆盖 183 行且全部 guarded。当前 `www` 生产构建产出 44 个 ledger 页面
> （加 `404.html` 共 45 个 HTML 文件），首页初始 JS 为 38,626 B raw / 15,580 B
> gzip -9（`homepageJs` 总计 56,844 / 23,039）。CP2 原型验收、CP3 同候选全矩阵
> 验收、发布授权与 Phase 3 最终验收仍未完成。用户已确认 Phase 3 的
> `www`/`oros-site` 视觉与信息架构按旧版保留并切换 Cloudflare Pages 到
> `www/dist-public`，因此 Phase 3 不勾选。

---

## 九、最终 Release Sign-off 门禁

| 验收维度 | 硬标准 |
|---|---|
| **对外发包与闭包** | 严格 3 包（`element` / `router` / `create`）；仓外独立 tarball 安装 + typecheck + Vite + HTTP 全通 |
| **体积与账本** | 静态页生产响应 `0 B` 可执行 JS（框架客户端脚本为 0；站点自有 `/preference.js`、`/search.js` 单独计量）；共享运行时目标 ≤ 6 kB gzip——**当前实测基线 9,807 B gzip -9（共享闭包逐文件合计；合并 gzip 9,271 B；`element-runtime` 单块 5,988 B、`document-shared` 3,205 B、`element-bootstrap` 614 B），按 §6.1 已用 comply-or-explain 记录偏差**；同步报告整页可达 JS、HTML raw/gzip 与 DOM 节点数；快照体积 ≤ 60 kB 作审查参考 |
| **水合与安全** | 三引擎全绿（含无 JS、慢网、HMR 恢复、干扰节点 Prod 自愈与草稿/焦点保留）；CSRF 全矩阵 403 拦截；`trustedHtml` 运行时 `WeakSet` 校验通过 |
| **环境矩阵** | 精确最低支持版 `Node 22.12.x` 与 `Node 24.x` 双绿 |
| **生态与文档闭环** | Oros 独立安装构建双语站全绿；`www/` 旧词清零、0 内联脚本 CSP、`/llms.txt` 校验全绿 |
