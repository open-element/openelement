---
status: active
translation_of: design-principles.md
---

# 设计原则

本文档是 OpenElement 的设计宪法，约束框架公共契约、运行期表面积、构建
机制与仓库本身的一切变更。它是活文档；修订本文档本身需要一条 ADR。

关键词 **必须**、**应当**、**可以** 分别按规范性要求、建议与可选
来解释。

工作规则是 **comply or explain（遵守或说明）**。偏离某条原则的变更并非
被禁止，但必须在提交信息或 ADR 中点名该偏离、并注明它与哪条原则做了
交换。未点名的偏离视为缺陷，直接回退。

## 适用范围：整个仓库

这些原则约束整个仓库——包源码（`packages/`）、工具（`tools/`）、测试与
fixture、文档（`docs/`、`www/content/`）与工作流（`.github/workflows/`），
不限于公共运行时。工具与交付代码同样受 P1、P5、P6、P8 约束：通用能力优先
交给成熟的上游工具；只有项目特有的缺口才保留自写代码，并且必须写明退役
条件。发布、资格验证与检查机制同样适用。

跨运行时规则：运行时与共享代码坚持 Web Standards / WinterCG 优先
（`fetch(Request): Response` 与 Web API）。Node 仅限宿主适配器、CLI、构建
与仓库工具；运行时功能不得硬绑 Node。Node 专用 helper 必须有明确的适配
边界，且每个声称支持的运行时都要在共享的公共契约上验证。

## 序言：框架为什么存在

按 [The Extensible Web Manifesto][ewm] 的立场：标准进程的成功方式是向
平台添加低层能力，并用这些原语解释高层「魔法」。库与框架存在的意义是
先行验证平台尚未吸收的模式——然后被吸收。

OpenElement 认真对待这个循环：框架是 **web 标准 API 之上的最小增量**——
只补平台（尚）未提供的部分，能在构建期支付的成本绝不在运行期支付，并
把自身的每一块都视为平台追上来时必须可删的债务。Declarative Shadow
DOM、CSS `@scope`、Speculation Rules API、View Transitions 这些特性
被采纳，恰恰因为它们让框架代码得以删除。

## 选民优先级

原则之间冲突时，按以下顺序裁决（改写自 [W3C TAG 设计原则][tag-dp]）：

1. 使用 OpenElement 所建站点与应用的人
2. 用 OpenElement 构建的开发者
3. OpenElement 自身的实现者
4. 实现的优雅程度

方便实现但损耗用户或开发者的变更，输。内部优雅但给交付应用增加运行期
表面积的变更，输。

## 五个设计问题

人类开发者和 Agent 遵循同一份[开发指南](../../DEVELOPER.md)，提交同样的验证证据。
先看变更涉及哪些问题，再按上面的选民优先级应用 P1–P8。以下是设计目标，
兼容性声明以实际验证的行为为准。[决策记录](../adr/ADR-0192-design-review.md)

- **Runtime Agnostic，运行时无关（P3、P8）。** 变更需要哪些宿主能力？
  用适配器隔离它们。在该功能声称支持的每种宿主上验证同一个公共契约。
- **Web Standards First，Web 标准优先（P1、P5、P7）。** 能复用哪些原生行为？
  说明平台缺口、最接近的先例，以及何时可以删除补偿实现。
- **HTML First，HTML 优先（P2、P4）。** 脚本执行前，HTTP 响应里已经有哪些
  内容、链接和控件？直接检查原始响应。
- **Progressive Enhancement，渐进增强（P4）。** 脚本延迟、禁用或失败时，
  哪些任务仍能完成？对依赖脚本的任务验证降级与恢复。
- **Agent First，面向 Agent 设计（P6、P8）。** Agent 仅凭发布产物能否发现
  API、依据诊断修复问题并验证结果？人读和机器读的视图从同一事实派生，
  构建工具留在构建端。

评审可移植组件时，先比较同一组件的单实例和多实例，再在消费方工程中比较
单个包和多个不同的包。分别测量 HTML 和 JavaScript 的原始及压缩体积，
检查模块图中重复的辅助代码和样式、DOM 中重复的结构。压缩能减少传输字节，
但不会减少 DOM 节点。

## P1 — 用平台

平台是默认实现。框架不得重造平台已提供之物；为补缺而提供的部分，是
附带退役条件的债务。

引用：[The Extensible Web Manifesto][ewm]；
[HTML Design Principles §3.5 Do Not Reinvent the Wheel][html-dp]；
[open-webcomponent 建议][open-wc]。

本仓实践：路由准入从 WHATWG `URLPattern` 派生；当前原生组件边界是
custom elements + Declarative Shadow DOM + light root；ADR-0173接受内部有状态
hostless组合与显式CE出口，不替代原生互操作；样式边界是 CSS
`@scope`；预取是 Speculation Rules API；页面转场是 View Transitions；
void 元素集合有唯一属主。自建正则路由、scoping 运行时、元数据提取器
不进仓库。

判别问句：_平台今天能做、或在标准轨道上即将能做这件事吗？能 → 框架
一行不写。_

## P2 — 编译期支付，不在运行期支付

复杂度花在构建期。交付物必须读起来像普通平台代码。给用户应用增加的
必要运行时必须最小、归属明确、经过测试，并与生成代码一起统计完整页面
可达闭包（ADR-0174）；移动字节位置不算收益。

引用：[W3C TAG Web Platform Design Principles][tag-dp]；
[The Rule of Least Power][least-power]；
[Svelte — Rethinking Reactivity][svelte]。

本仓实践：编译器把获准组件降为自带 mount/claim/update/dispose 与服务端渲染
代码的生成模块（ADR-0174）。生成元素 shell 拥有元素生命周期；浏览器经平台
解析器采用服务端渲染 DOM（shadow root 用 Declarative Shadow DOM），生成的
claim 代码绑定到被采用的节点。Alpha17 已退役序列化 Part Program 及其通用
执行器与校验器，故运行期表面积是该 shell 加一个闭合的内部 helper 集合，
而不是通用解释器。必要 Signals、身份、事件、region 与清理 helper 可以保留，
但需唯一 owner、行为证据和字节归因。无 VDOM 或 runtime JSX fallback；不受
支持的写法以源码定位诊断拒绝。服务器 IR 无需为了与客户端形式一致而重写。
helper/ABI/wire 的稳定格式须在消费者证据形成后冻结。

判别问句：_这增加的是构建期表面积还是运行期表面积？运行期表面积需要
ADR。_

## P3 — 服务端契约即 WinterTC

每个服务端边界都是 `fetch(Request): Promise<Response>`。服务端 API
表面积必须落在 [WinterTC Minimum Common Web Platform API][wintertc]
加显式声明的扩展之内。运行时不许向用户代码渗漏：无 `process.env`、
无 Node HTTP 桥、框架无关的公共契约中不出现仅 Node 可用的框架上下文或
框架特有的上下文对象。Node 仅限宿主适配器、CLI、构建与仓库工具；共享与
运行时代码不得硬绑 Node。

Hono 是位于该边界之后、可替换的内部默认引擎，不属于 OpenElement 的公共
契约。公共 handler、middleware、页面 loader 与 renderer 保持 WinterCG
`(request, ...) => Response` 形态与 OpenElement 自己的
`{ request, params, searchParams, url }` 路由上下文；除可选的
`@openelement/router/hono` 适配器子路径外，Hono `Context` 或 `Handler` 类型
不出现在公共签名中。`createPageHandler` 返回框架无关的 handler，
`@openelement/router/http` 保持纯 WinterCG middleware，
`@openelement/router/hono` 提供可选适配器（这些适配器按设计返回 Hono 类型），
用于包装 Hono app 或把 OpenElement handler 挂到 Hono 路由上。生成式
Framework Mode 运行时与默认
显式 HTTP 路径在内部经薄 WinterCG facade 或 handler 包装组合到 Hono；
结构化 `.fetch` 边界允许在不改变入口契约的前提下替换引擎（见
[ADR-0152](../adr/ADR-0152-product-router-and-alpha-convergence.md)）。

引用：[WinterTC][wintertc]（规范性引用，Ecma International）。

本仓实践：权威派发是 `dispatchRequest(request) => Promise<Response>`；
fetch middleware 是方言无关的 WinterCG 形态
`(request, next) => Promise<Response>`，在处理器边界组合；dev server、
`start` CLI、fixture server 与 Nitro 生产入口跑同一个 handler。Hono 5 是
常规依赖，也是生成服务端运行时与默认显式 HTTP 路径的内部默认组合/路由
引擎，作为成熟上游替代自建框架；它位于薄 WinterCG 边界与可选
`@openelement/router/hono` 适配器之后，公共契约保持框架无关，使 Hono
可被替换或移除。

判别问句：_它在 Node、Workers、Nitro mount 上不改一字能跑吗？_

## P4 — HTML 优先：HTTP 保真与渐进增强

**HTML 是产品，HTTP 是它的传输层。** 第一份响应是完整的 HTML 文档，
其内容、链接与控件在脚本执行前即可工作。JavaScript 只就地增强单个交互，
永不成为阅读、导航或提交表单的前提。HTTP 语义保持忠实，因为它是让这段
HTML 旅程可靠的传输契约。

HTTP 语义绝不静默降级。表单无 JavaScript 可用；GET 缓存语义不被
悄悄弱化；重定向、状态码、方法语义保持忠实。安全边界 fail closed。

引用：[HTML Design Principles §3.2 Degrade Gracefully][html-dp]；
[Remix 文档][remix]。

本仓实践：导出 action 的页面可以保持静态 GET——预渲染并保留静态缓存
语义——其 POST 在请求期运行（ADR-0120 修订）；action POST 以 303 PRG
重定向、422 校验重渲染、RFC 9457 problem JSON（fetch 调用方）应答；
框架生成的 script 携带请求级 CSP nonce，使浏览器自身的安全边界能够
接纳；SSG 按设计拒绝 nonce，而不是输出错误的静态产物。
受管页面在脚本执行前即可流式或缓冲输出完整可用的 HTML；island 就地增强
已有宿主，并保留草稿、焦点、选区与节点身份。

判别问句：_关掉 JavaScript、开启 CSP、前面放一层缓存——还成立吗？_

## P5 — 为删除而设计

每一层都必须可删。兼容仅限部署边界。每个 shim 落地时必须写明退役条件。
可扩展性是**格式**的属性，不是表面积的属性：格式带版本号与自描述条款，
因而可以生长；而为尚无人需要的功能预留扩展点，是没有 owner 的表面积。

可选薄层与适配器也不例外。每一层都要写明它填补的项目特有缺口、能够使其
退役的上游或平台能力，以及它应在何时被删除而不是继续扩展。仅为桥接内部
默认引擎（例如 Hono）而存在的薄 WinterCG 包装或适配器，在该引擎被替换、
或平台/上游使这层桥接不再必要时删除；它不会变成永久的公共抽象。

**APPROVED TARGET（2026-11-03）：** 公共 Class/Decorator 作者 API 退役，且
**不为其构建兼容适配器**（ADR-0173 第四次修订）。原生 Custom Elements 仍是
公共平台边界；平台要求元素时，编译器仍可在内部生成 class。**CURRENT FACT
（Alpha17）：** class 作者路径已不再交付；Alpha16 class lane 删除已移除公共
Class/Decorator 作者面，且未构建适配器。

退役受证据约束：替代必须覆盖被退役能力清单——是语义，而不只是 API
名称——必要能力不得推迟到后续产品化里程碑。

**SUPERSEDED HISTORY（2026-11-03，D-O3）：** 本条早期版本带有一个旧 class
作者迁移临时例外——通过唯一适配点保留既有 class 作者，共享后端与 Signals，
不建立第二 renderer；只在能力覆盖、真实迁移与发布资格满足后退役，不设强制
立即重写或固定删除版本。该例外已被批准的第四次修订取代；适配器不存在，
也不在计划内。见
[ADR-0173 第四次修订](../adr/ADR-0173-component-execution-and-composition.md#superseding-amendment-2026-11-03-fourth-pass--approved)。

引用：[The Extensible Web Manifesto][ewm]；
[Write code that is easy to delete, not easy to extend][tef]。

本仓实践：Nitro mount 被关在 `dist/server` 出口，对应用代码不可见；
字符串拼接的 script 注入器与 `Function.toString()` 配置序列化被直接
删除而非包上兼容层（Alpha 允许破坏性清理）；Class 作者 API 退役且不建
兼容适配器（ADR-0173）；退役的 ADR 留在 Git 历史中，而不是另建平行文档。

判别问句：_平台明天原生支持了这个，我们具体删什么、应用代码动几行？
答不出 → 这个抽象不该存在。_

## P6 — 单一来源，无平行机制

数据已存在于标准产物——模块图、类型检查器、文件系统、Playwright
report、打包 tarball——时，仓库不得在旁边长出第二份 source of
truth。不为已知机制另建注册表、扫描器或手工维护的副本。不可避免的
副本必须配漂移守卫，且守卫以临时为意图。P8 把本条从副本扩展到写者：
一条边界上有两个写者，就是一份正在流动的第二事实源。

本条是本仓内部判例，立于 Alpha.1 闭包：禁列表漂移曾是真实安全缺口
的根因；硬编码文件清单让新文件逃过 typecheck；无身份绑定的 sidecar
让 E2E 证据可伪造。

本仓实践：一份 protocol 层禁列表谓词服务编译器、客户端校验器与服务端
校验器；starter 用原生目录递归做 typecheck；E2E 证据从原始 Playwright
report 重算，并以 SHA-256 与候选 SHA 绑定。

判别问句：_这是第二份 source of truth 吗？_

## P7 — 评审四问

任何进入框架的新代码在评审中回答四个问题。前三问重述 P1–P3；第四问
是制度化的先例审查。

1. 平台能做吗？（P1）
2. 成本能在编译期支付吗？（P2）
3. 必须在运行期的话，它读起来像平台代码、并遵守服务端契约吗？（P3）
4. 最近的成熟先例是什么，我们的差异是刻意选择的吗？

第四问的工作先例库：[Extensible Web Manifesto][ewm] 谱系
（Polymer → [Lit][open-wc]）、[Enhance][enhance]（HTML-first、标准
主义）、[Remix][remix]（HTTP 保真）、[Astro 岛屿架构][islands]
（选择性 hydration）、[Svelte][svelte]（编译期支付）、
[Hono][hono]（成熟上游 HTTP 框架，位于薄 WinterCG 边界之后，作为可替换的
内部默认引擎；当另一个 `.fetch` 引擎被证明是更好的默认、或平台/上游使
桥接不再必要时，删除其包装与适配器）、
[htmx essays][htmx]（行为局部性）、[The Art of Unix
Programming][taoup]（过程纪律：小部件、文本通道、以生成代替手工维护、
失败要响），经 P5 与「输出纪律」收窄后适用、[WinterTC][wintertc]（服务端
契约）。说不清与先例的差异 = 设计漂移，打回。同一先例检验也约束仓库工具：
成熟上游工具是默认；自写代码需要项目特有缺口与退役条件。

## P8 — 接缝单一所有权

每条接缝——一个系统写、另一个系统读的边界——必须有且只有一个具名所有
者。跨越接缝的工件必须从所有者的事实派生，不得并行维护第二份副本。每条
接缝必须配一条常驻的消费方形态测试：按下游消费该边界的真实方式书写，两
侧漂移时即失败。

本条是本仓内部判例，立于 alpha.9 发布后审计
（[ADR-0163][adr-0163]）：八个缺陷，全部根植于所有权含糊的边界——同一
属性上两个样式写者、两份颜色事实、两个构建阶段、模板与仓库的知识之争、
任务与根目录的作用域之争、两处生命周期交接。前两句把 P6 从事实源扩展到
事实的写者；第三句是新增的制度化条款。

本仓实践：接缝登记表（[seams.md][seams]）逐条登记在役接缝的所有者、
方向、跨界工件与守卫测试。跨界工件暂无法改为派生时，紧急形态是对副本配
漂移守卫并写明退役条件（P5）；与 P6 一致，守卫以临时为意图。

判别问句：_这条边界是否只有一个写者？它的消费方形态测试抓得住第二个
吗？_

## 输出纪律

命令的 stdout 是数据通道。工具没有意外要说时就不出声，其输出才能不经过
滤直接被下一个程序读取；通过的检查只打印一行摘要。

这一节把「沉默」收窄到**输出**，并禁止它的误读。沉默从不授权一条悄悄跳过
工作、丢掉诊断、或把文件漏出生成产物的代码路径：那是 P4（失败关闭）与 P8
（守卫接缝）的失败，必须报出来。失败的检查要给出路径、行号，以及它没有满足
的期望。

判别问句：_安静的是输出，还是工作本身？_

## 方向接受不等于能力已交付

[ADR-0173](../adr/ADR-0173-component-execution-and-composition.md)与
[ADR-0174](../adr/ADR-0174-generated-code-runtime-and-compatibility.md)为后继架构
修订P1/P2/P5。接受不是实现证据：新组件/codegen切片仍NOT RUN，名称/类型/ABI
未冻结。P6/P8保持单一后端、Signals引擎与DOM owner，不授权平行兼容机制或
手工维护的第二事实源。

## 平台追账评审

每个 release 周期，维护者列出平台新近使其冗余的框架代码并删除之。
这是 P1 与 P5 保持诚实的机制：待办应当朝着原语收缩，而不是朝着
聚合框架生长。渲染岔路与可选模式在每次评审中用同一把尺子重新量，
不能证明其表面积即退役。

## 参考文献

- [The Extensible Web Manifesto (2013)][ewm]
- [W3C TAG — Web Platform Design Principles][tag-dp]
- [W3C — HTML Design Principles (2007)][html-dp]
- [W3C TAG — The Rule of Least Power (2006)][least-power]
- [WinterTC — Minimum Common Web Platform API][wintertc]
- [Remix 文档][remix]
- [Svelte — Rethinking Reactivity][svelte]
- [open-webcomponent 建议][open-wc]
- [Enhance 文档][enhance]
- [Hono 文档][hono]
- [Jason Miller — Islands Architecture][islands]
- [htmx essays][htmx]
- [tef — Write code that is easy to delete][tef]
- [The Art of Unix Programming (2003)][taoup]

[adr-0163]: ../adr/ADR-0163-seam-single-ownership.md
[seams]: seams.md
[ewm]: https://github.com/extensibleweb/manifesto
[tag-dp]: https://w3ctag.github.io/design-principles/
[html-dp]: https://www.w3.org/TR/html-design-principles/
[least-power]: https://www.w3.org/2001/tag/doc/leastPower.html
[wintertc]: https://wintertc.org/
[remix]: https://remix.run/docs
[svelte]: https://svelte.dev/blog/svelte-3-rethinking-reactivity
[open-wc]: https://open-wc.org/
[enhance]: https://enhance.dev/docs/
[hono]: https://hono.dev/
[islands]: https://jasonformat.com/islands-architecture/
[htmx]: https://htmx.org/essays/
[tef]: https://programmingisterrible.com/post/139222674273/write-code-that-is-easy-to-delete-not-easy-to-extend
[taoup]: http://www.catb.org/esr/writings/taoup/html/
