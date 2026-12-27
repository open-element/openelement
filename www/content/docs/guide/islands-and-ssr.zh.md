---
title: 'Islands 与 SSR'
lede: 'SSR 与 DSD 提供文档基线。Islands 在声明的边界上添加客户端行为。'
order: 90
---

## Light DOM、DSD、SSR 与 islands

本指南反复出现的这些术语不是互相竞争的默认值：它们回答两个不同的问题——**组件的标记落在哪里**（root 选择：light DOM 或 shadow DOM），以及 **HTML 到达浏览器之后发生什么**（DSD、SSR、islands）。

| 术语 | 它是什么 | 它决定什么 |
| --- | --- | --- |
| Light DOM | 组件把子节点渲染进文档树本身 | 没有样式边界：页面样式直接作用于子节点 |
| Shadow DOM | 组件渲染进自己拥有的 shadow root | 有样式边界：外部的类选择器到不了组件的子节点 |
| DSD（Declarative Shadow DOM） | 一种平台 HTML 格式，用标记携带 shadow root——`<template shadowrootmode="open">` 由浏览器原生解析 | shadow 内容在任何客户端 JavaScript 加载之前就已存在，且不涉及任何框架 |
| SSR | 在服务端把页面渲染为 HTML：静态路由在构建期，`renderIntent: { mode: 'dynamic' }` 路由按请求 | 首个响应里包含什么 |
| Islands | 按模块选择进入客户端投递，声明在组件旁 | 组件的 chunk 是否、以及何时被拉取、其行为何时绑定 |

**Root：light 还是 shadow。** 每个生成元素都由默认导出的函数组件与 `defineIslandConfig` sidecar 组成。sidecar 的 `root` 字段决定组件内容的渲染位置：`light` 是默认值，`shadow` 声明 open shadow root，`closed` 声明封装的 shadow root。服务端渲染的 shadow root 通过 Declarative Shadow DOM 交付。root 的选择决定样式可达范围。

**DSD 是浏览器格式，不是客户端框架。** Declarative Shadow DOM 是平台 HTML 格式：`<template shadowrootmode="open">` 由 HTML 解析器解析成真正的 shadow root，不需要脚本；closed root 使用 `shadowrootmode="closed"`。生成的 HTML 用 DSD 作为 shadow-root 组件的线上格式，因此标记在任何客户端模块被拉取之前就可读、已样式化。DSD 与交互性无关：DSD 组件也完全可以保持静态。

**先服务端 HTML，再浏览器 upgrade。** 服务端把编译组件序列化为 HTML——静态路由在构建期，动态路由按请求，两边是同一份程序。light DOM 本来就在文档里；DSD 被解析成 shadow root。对于已声明的 island，生成的客户端模块会定义 Custom Element，浏览器随后 upgrade 它：编译后的 claim 对已经存在的 DOM 应用同一份程序，并绑定模板声明过的处理器。sidecar 的 `properties` 项定义宿主可访问的属性与 attribute 通道。不会重建树，不会用字符串查找绑定，也不会从 `data-*` attribute 合成事件。没有客户端模块的组件会保留服务端渲染的标记与样式。

**Island 投递。** 在 `defineIslandConfig` 中，`ssr` 决定服务端是否序列化组件内容，`root` 决定内容以 light DOM 还是 DSD 交付。构建保留 `dsd` 作为兼容性元数据。`hydrate` 控制浏览器端投递，包括只交付服务端 HTML 的 `'none'` 和只在浏览器渲染的 `'only'`。构建会逐页记录可达的 island，所以每个页面只拉取自己 manifest 里点名的 chunk。island 为组件增加在浏览器中运行的状态、处理器和生命周期。

整条路径，一行一个阶段：

```text
1  请求
   │
   ▼
2  服务端渲染——静态路由在构建期，
   动态路由按请求
   │  产出
   ▼
3  HTML——light DOM，或声明了 shadow root
   时的 DSD
   │
   ▼
4  浏览器解析——DSD 无需脚本就变成真正
   的 shadow root
   │
   ▼
5  Custom Element upgrade——只为生成的
   客户端模块随 island 发布的元素运行：
   claim 复用既有 DOM
   │
   ▼
6  交互——island chunk 按其声明的策略
   加载，随后状态与处理器开始运行
```

步骤 1–4 复用的都是服务端已经产出的内容：不需要任何客户端工作，HTML 本身就是页面。步骤 5 只为已声明 island 发布的生成客户端模块加载代码，而且复用既有 DOM 而不是重建。步骤 6 是唯一与 island 专属的步骤：它只在模块声明了 `hydrate` 策略的地方运行，没有任何交互 island 的页面不会执行自己页面的 island chunk。

只使用静态 island 和浏览器原生能力的页面可以完全省去框架 JavaScript。交互式 island 升级时会复用服务端渲染的 DOM。之后 signal 变化只会更新读取该值的 DOM 绑定。

## 服务端优先

静态页面在构建时渲染。浏览器可以在加载任何 island 模块之前显示 light DOM 或声明式 shadow root。即使禁用 JavaScript，静态页面仍然可读。[API 路由](/zh/guide/api)在请求时执行，不会预渲染。

页作用域组件——位于 islands 目录之外、以标签组合进页面的编译模块——只做服务端渲染，这是契约而非降级。它们的组件代码不会随客户端发布：浏览器收到的是按 sidecar root 序列化的 HTML（light DOM 或 DSD），且永远不会升级它们，因此它们在运行时没有生命周期、事件处理器或 context。任何必须在浏览器中响应的东西都采用 island 形态，并只为那条边界付费。每种形态如何被发现见[编译模块文法](/zh/guide/compiled-grammar)——页作用域组件经路由导入链以默认导出被发现，island 经页面/岛模板扫描被发现、无需导入。

确实无法预渲染的页面声明 `renderIntent: { mode: 'dynamic' }`，通过生成的 `dist/server` 入口按请求渲染。它仍是同一个编译程序——只是由 loader 而不是构建来提供数据——所以把页面在 static 与 dynamic 之间移动，改变的是渲染位置，而不是标记的产生方式。保留静态 GET 但导出 action 的页面照旧保持预渲染，只有它的 POST 会分派到服务器。

## 流式 SSR、岛与公开页面再生成

[混合报价示例](https://github.com/open-element/openelement/tree/main/examples/mixed-quote)通过包在 Hono 应用外的薄 WinterCG 处理器提供显式 HTML 路由。在 `/stream/2` 上，第一个报价及其操作链接先到达，第二个报价仍在生成。禁用 JavaScript 也应能读取报价、使用链接。启用脚本后，在第二段到达前操作第一个报价，确认更新没有被后续 HTML 覆盖。

公共 HTTP 边界是纯 WinterCG `Request`/`Response`。示例在内部保留 `new Hono()` 应用并导出 `toFetchHandler(app)`；页面处理器来自 `createPageHandler`，通过 `toHonoHandler(...)` 挂到 Hono 路由上，因此路由表、`notFound`、重定向和缓存头仍由 Hono 自己负责，而入口与页面处理器保持框架无关。如果应用希望不依赖框架，也可以导出普通 fetch handler 并使用可选的 `@openelement/router/http` 中间件；直接导出 Hono 应用（或任意 `.fetch` 框架）是 escape hatch。用内部 `@openelement/router/internal/document` 的 `createPageHandler` 时，应用的 `render` 可以返回 `ReadableStream`。先确定状态码和响应头。输出完整宿主及声明式 Shadow DOM 后再加载对应的外部脚本。加载同名标签的定义可能同时升级多个实例。让请求取消信号传给上游，并在流取消时释放资源。

示例中的增量静态再生成（ISR）由应用显式启用。普通预览不会自动缓存流。示例只允许一个匿名 GET 地址生成共享快照，两个报价都成功且流结束后才写入。带 Cookie、授权头或查询参数的请求绕过此缓存。第二段失败时保留可读的首段和重试链接，不能用残缺的 HTML 覆盖旧快照。

## 声明的 islands

在 island 模块中，组件旁的配置声明客户端加载策略。下面的计数器从宿主读取标签，并在每个实例中维护点击次数。

```tsx
import { signal } from '@openelement/element';
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'profile-counter',
  properties: { label: { default: 'Views' } },
  hydrate: 'visible',
  ssr: true,
  root: 'shadow',
});

export default function ProfileCounter(props: { label: string }) {
  const count = signal(0);
  return (
    <button type='button' onClick={() => (count.value = count.value + 1)}>
      {props.label}: {count.value}
    </button>
  );
}
```

默认导出是函数组件。`defineIslandConfig` sidecar 声明它的 tag、root、宿主属性与投递策略。`hydrate` 决定模块何时被 import——`'load'` 用于首屏关键控件，尽早导入并升级，`'idle'` 用于可以等待的工作，`'visible'` 用于接近视口才重要的组件，`'media'` 用于按能力门控的加载（chunk 只在 island `media` 字段声明的查询匹配期间拉取），`'only'` 用于跳过 SSR 的浏览器专用组件。将 `ssr: true` 与 `hydrate: 'none'` 搭配使用，组件只交付服务端 HTML，保留 manifest 中的 island 记录，客户端 JavaScript 为零。构建会逐页记录结果，因此页面永远到不了的 island 永远不会被执行。

upgrade 本身是浏览器的 Custom Element 机制。编译生成的服务端渲染器输出 Declarative Shadow DOM。浏览器定义生成元素之后，claim 函数会把模板声明的处理器绑定到现有 DOM。attribute-backed 值来自 sidecar 的 `properties` 声明。不会重建树，不会用字符串查找绑定，也不会从 attribute 合成事件。

**实验功能 · 局部自定义元素注册表。** 两个 island 可以为同一个 `<x-card>` 标签选择不同的构造器。假设 `app/card.ts` 导出了 `Card` 类，且该模块及其依赖都不会自动全局注册元素。在 `app/islands/account-panel.tsx` 中写入以下内容。

```tsx
import { defineIslandConfig } from '@openelement/router';
import { Card } from '../card.ts';

export const openElement = defineIslandConfig({
  root: 'shadow',
  hydrate: 'load',
  ssr: true,
  scopedElements: { 'x-card': Card },
});

export default function Panel() {
  return <x-card>账户详情</x-card>;
}
```

`scopedElements` 需要单个 `root: 'shadow'` 宿主，映射值必须是静态导入的构造器。浏览器支持局部注册表和声明式 Shadow DOM 延迟升级时，每个实例都会获得独立的原生注册表，重新连接时继续使用它。禁用脚本后仍可阅读服务端输出的文字。

要使用第二种卡片实现，可以在另一个 Shadow DOM island 中导入不同的构造器，仍然映射到 `x-card`。两个外层 island 的标签名必须不同，只有子元素的名称属于局部注册表。服务端保留子元素的 HTML 属性和内容，Router 在所属 island 激活时加载构造器。

请在目标浏览器中检查实际的 Shadow Root。开发时修改构造器会重新加载页面，因为原生注册表无法替换已经定义的构造器。

缺少隔离能力时，Router 会保留可读内容并报告激活失败。外部脚本若全局注册同名标签，浏览器仍可能升级这些元素。无法排除这种脚本时，请使用普通 HTML 或独立文档。

## 迟到宿主

已声明 island 的宿主不必在页面的 ready 扫描时就已存在。第三方组件、另一个 island 的渲染、或应用在一次异步请求后运行的代码，都可能在之后创建它——在 open shadow root 内，或在 light DOM 里。只要本页仍有「已声明但工厂尚未被消费」的 island，调度器就会按有界预算重跑同一套页面范围扫描：每个 3000 ms 窗口最多 6 次尝试，最多 3 个窗口且只有 island 模块仍在加载时才续期，并在每次探测入口与每个续窗入口检查 9000 ms 绝对上限。因此被挂起或节流的页面无法在上限之后才激活宿主。预算内找到的宿主会沿其声明的策略激活，并触发同样的 `open:ready` 事件；调度器只是重新询问宿主是否存在，真正做出激活决定的仍然只有 `load()` 的宿主门——「页面永远到不了的 island 永远不会被拉取」这条承诺不变。

只有一次机会的两种策略也在覆盖范围内。`'idle'` 页面的空闲尝试在无宿主时执行过后，deferred 步骤会启动同一套有界查找（加载本身仍走浏览器的空闲调度）；`'media'` 页面的查询在宿主仍缺失时翻为匹配，则查询的 change 监听器会启动它。若上限耗尽而仍有已声明 island 未激活，调度器会在 `document` 上派发一次信息性的 `CustomEvent('open:island-host-timeout')`，`detail.pending` 会点名这些 tag。该事件是提示而非错误——页面声明了本页不使用的 island 是合法的——之后的显式 rescan 或媒体变更仍可激活这些 tag。

## Light islands

island 在 `defineIslandConfig` sidecar 中声明 root。`root: 'light'` 把子节点放入文档树。`root: 'shadow'` 和 `root: 'closed'` 分别把子节点放入 open 和 closed shadow root，服务端序列化组件时用 Declarative Shadow DOM 交付这两种 root。这个设置也决定组件的样式边界：

```tsx
export const openElement = defineIslandConfig({
  tag: 'status-panel',
  hydrate: 'visible',
  root: 'light',
});
```

sidecar 是生成元素编译器与 Router island 投递路径共同使用的 root 声明，因此构建各阶段读取的是同一份 tag 和 root 信息。

生成的 light root 在 SSR 时可以把具名或默认子节点投影到对应插槽，也会投影条件分支或列表当前选中的输出。服务端 HTML 会正确呈现；未展开的嵌套宿主则保留原始 `oe:when` 和 `oe:each` 回退标记。目前不支持通过生成的 light root 进行交互式投影：父组件与子组件的 claim 都需要接管同一批节点。SSR 会给这类宿主写入内部标记，任一 island 升级时都会在 claim 前以 `OEIR_LEAF_UNSUPPORTED_LIGHT_SLOT_PROJECTION` 失败。如果条件或列表起始为空、之后可能生成子节点，也会触发同一保护。交互式投影请让子组件使用 shadow root 与原生 `<slot>`；否则应让这段组合只做服务端渲染。

Light island 是 utility-first 样式的实际路径。shadow root 是一道样式边界——在其外部编写的类选择器到不了组件的子节点——所以 shadow island 需要编译器侧的 utility 提取来跨越它；而 light island 的子节点是普通文档节点，页面已编译的样式表本就覆盖它们。代价是放弃了 shadow root 本会提供的隔离。

## 小运行时

交互页面共用一个引导脚本。生产环境的 HTML 可以预加载引导脚本的直接 JavaScript 依赖，让浏览器同时发现入口和这些模块。页面会告诉引导脚本哪些 island 宿主可以激活，其中包括构建时能够识别的、由组件生成的子 island。应用脚本或增强表单如果可能引入其他宿主，页面会保留完整的激活信息。浏览器在 island 到达激活时机时才请求它的 chunk。对于在加载时或空闲时激活的 island，构建可以预加载它们共享的运行时依赖。可见性与媒体查询触发的 island 则在满足条件后请求各自的依赖。普通链接在导航前不会请求目标页面的 island chunk。需要让浏览器提前加载目标文档时，可显式设置 Router 的 `speculation` 选项。

这个预算正是静态表面重要的原因。凡是能用标记表达的——内容、布局、文档，甚至样式完整、看起来可交互的组件——都应保持静态 DSD；island 只留给状态与浏览器 API。两种情况下的组件代码完全相同，所以这个决定是一次声明而不是一次重写，也可以在组件真实需求明确后再回来调整。

## 另见

- [DSD 渲染](/zh/architecture/dsd)——服务端输出背后的平台契约。

## Architecture: Islands and SSR

## 静态表面

服务端发出的是一份完整文档：页面标记、按宿主限定作用域的样式表，以及每个组件的内容——装在 Declarative Shadow DOM 模板（`<template shadowrootmode="open">`）里，或在组件声明 light root 时直接落在 DOM 中。浏览器原生解析这一切，因此在任何框架模块被拉取之前，页面已经可读、已样式化、可被抓取。

每个组件会被归入四个层级之一，层级决定服务端写入什么、客户端模块之后接管什么：

- `dsd-static`——序列化为 DSD；永远不会有客户端模块加载它。
- `dsd-interactive`——序列化为 DSD；upgrade 时由编译后的 claim 绑定行为。
- `light-dom`——编译为 light root；没有 shadow 边界，文档样式直接生效。
- `pure-island`——浏览器专用；服务端只写宿主标签与序列化 props，渲染归客户端所有。

同一套分类也在构建期准入第三方元素（标准 Custom Elements、Lit、FAST、Stencil），并给出可操作的诊断，而不是放行一个渲染不出来的组件。

## Hydration 边界

island 模块在所导出的组件旁用 `defineIslandConfig({ hydrate, ssr, root })` 声明投递策略。构建会把结果逐页记录进 island manifest。每个页面对应一份 JSON 产物，其中包含路由、每个 island 的标签、层级与策略，以及已发射的 chunk URL。生成的客户端入口只导入该页面允许投递的模块。

因为 manifest 与 HTML 一同产出，构建产物无需打开客户端 bundle 就能回答「这个页面加载哪些 JavaScript，什么时候加载」。

## 渐进式行为

生成的 claim 函数把模板声明的处理器绑定到现有 DOM，并读取 sidecar 中声明的宿主 attribute。仅客户端 island 首次挂载。未被触及的节点从不重渲染，没有按字符串查找的绑定发现，也不会从 `data-*` attribute 合成事件。

策略决定 chunk 何时被拉取——`load`、`idle`、`visible`、`media` 或 `only`。`media` island 在 island 的 `media` 字段声明查询，chunk 只在该查询匹配期间拉取。在它到达之前，元素保留服务端标记与样式：页面从不依赖任何 island 已经加载，而永远到不了的 island 除了自己的 chunk 之外不付出任何代价。

## 升级模型

编译器从同一个组件生成服务端渲染器和浏览器端的挂载与 claim 函数。每个 island 各自安排加载时机。应用也可能加载共享的引导脚本。

openElement 使用浏览器的 Custom Element upgrade 机制。SSG 先写出 HTML，然后生成的客户端入口只导入当前页面用到的 island 模块并注册其编译类。

## 四个层次

### 第 1 层 — `dsd-static` — 无客户端 JavaScript

使用 shadow root 的静态组件在 SSG 时输出 DSD。即使不加载客户端模块，内容仍然可见。

### 第 2 层 — `dsd-interactive` — DSD 加编译 claim

编译生成的服务端渲染器输出 DSD。upgrade 时，生成的 claim 函数将模板声明的事件处理器绑定到现有 DOM——没有 binding 发现遍历，没有字符串方法查找，也没有 `data-on-*` 事件属性。

### 第 3 层 — `pure-island` — 客户端渲染

使用 `hydrate: 'only'` 或 `ssr: false` 时，服务端输出宿主标签和可序列化的初始值。客户端根据 `root` 配置在 light DOM 或 shadow DOM 中首次渲染。

### 第 4 层 — `light-dom` — 无 shadow 边界

声明了 light root 的组件把内容渲染进 light DOM，没有 DSD 封装，因此文档级样式直接生效。编译默认值是 light root；shadow root 按组件选择进入。这类 island 仍适用 hydration 策略。

## 策略

- `load` — 为首屏控件（如导航与主题）立即导入。
- `idle` — 在浏览器空闲时间为非关键交互组件导入。
- `visible` — 同一标签的任一实例接近视口时，导入一次模块。注册后，同一注册表中所有已连接的同名实例都会升级，包括仍在屏幕外的实例。
- `media` — 在声明的媒体查询匹配时导入。
- `only` — 对无法产出可靠 DSD 的纯浏览器组件跳过 SSR。
- `none` — 省略客户端 chunk。搭配 `ssr: true` 时只交付服务端 HTML。

## Props 不是事件

组件通过函数参数读取 props。上例在 `openElement.properties` 中声明了 `label`，因此 `<profile-counter label="阅读次数">` 会把“阅读次数”传给 `props.label`，省略该属性时使用默认值 `Views`。升级时，运行时从宿主属性和适用的 JSON 初始值恢复已声明的 props。编译生成的 claim 函数把 JSX 中的 `onClick` 处理器绑定到已有按钮。

## 动态内容

`ProfileCounter` 的每个实例都用 `signal(0)` 保存自己的计数。点击按钮会更新 `count.value`，模板中读取该值的文本随之更新。需要直接插入 HTML 时，仅对已清洗的非交互内容使用 `trustedHtml`。
