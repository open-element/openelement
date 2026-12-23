---
title: '选 island 策略'
lede: '六个策略，每个组件做一次决策：它的 JavaScript 何时可以加载，在此之前读者得到什么。'
navLabel: 'Island 策略选型'
order: 122
section: 'Recipes'
---

## 默认是不做 island

渲染内容、布局或文档的组件保持 `dsd-static`：序列化为 DSD，永远没有客户端模块。只有需要运行时状态或框架互操作的组件才晋升为 island。下面的决策假设晋升已经物有所值。

## 六个选项

```tsx
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({ hydrate: 'visible', ssr: true, dsd: true });
```

- `load`——首屏关键控件：导航、搜索、主题。尽早导入并升级。
- `idle`——交互但非关键：计数器、表单、选项卡。调度到空闲时机执行；实际时机受调度器的 fallback 影响（idle 回调、动画帧或固定超时）。
- `visible`——首屏之下的分量：评论、图表、嵌入。任一实例接近视口就会触发该标签的模块导入。如果每个实例都要等到可见时才执行高成本操作，例如启动图表动画，请在组件内单独观察可见性。
- `media`——按能力开关的分量：在 island 的 `media` 字段声明媒体查询，查询命中时才拉取。
- `only`——无法产出可靠 DSD 的纯浏览器组件（canvas、媒体、WebGL）。服务端只输出宿主标签与序列化 props；跳过 SSR。
- `none`——纯 SSR：服务端照常序列化该组件，但构建永不发射它的 chunk。适用于只交付服务端 HTML 的组件。

## 迟到宿主

策略决定 island 的 JavaScript 何时加载，而不是「之后才出现的宿主是否还会被发现」。第三方组件可以在页面扫描之后于它自己的 open shadow root 里创建宿主；只要本页仍有已声明但未激活的 island，调度器就会持续进行有界查找——`'idle'` 页面（空闲尝试执行后开始查找）与 `'media'` 页面（查询翻为匹配时开始查找）也包含在内。tag 仍按其声明的策略激活，并触发同样的 `open:ready`。若 9000 ms 预算先耗尽，信息性的 `open:island-host-timeout` 事件会点名该 tag，显式 rescan 仍可激活它。真正不使用该 island 的页面依旧不会拉取任何东西。

## 实例决策

- **主题切换** → `load`。它必须响应第一次点击；来晚了会闪错主题。
- **文档搜索** → `load`。同理：头部控件是首屏 chrome。
- **代码块复制按钮** → `idle`。有用，但读者在进页面的最初一刻用不上它。
- **文章下的评论区** → `visible`。重、在页面深处、经常到不了。
- **hero 上的实时光标跟随** → `only`。它无法有意义地 SSR，也绝不能拖慢文档。
- **站点布局 chrome** → `none`。外壳在服务端渲染一次；浏览器端不会有任何变化，因此交付零客户端 JavaScript。

## 在此之前

chunk 到达之前，元素保留服务端标记与样式——DSD 内容，或 `only` 的声明宿主标签。页面从不依赖任何 island 已经加载，正因如此，上面的选择只关乎时机，从不关乎正确性。

## 另见

- [Islands 与 SSR](/zh/guide/islands-and-ssr)——在应用中声明策略。
- [核心概念](/zh/guide/core-concepts)——组件契约，以及 island 策略所处的位置。
- [术语表](/zh/guide/glossary)——island、策略、manifest 一处速查。
