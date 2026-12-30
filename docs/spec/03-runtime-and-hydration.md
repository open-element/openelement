# Beta 3 规范 · 运行时与水合

本页是[锁稿](../architecture/beta3-spec.md)（Single Source of Truth）第六节的
拆分规范；冲突时以锁稿 D1–D8 为准。

## 运行时边界与自主标签（D7）

Element 负责信号、生命周期、模板挂载、claim 与节点更新；表单关联、
WCCG Context、`Form` 增强按需 tree-shake。共享核心运行时目标 4–6 KB
gzip 上限；账本另报整页可达 JS、HTML raw/gzip 与 DOM 节点数。

静态组件输出 HTML、0 B JS。活组件输出独立自主 Custom Element 标签
（如 `<oe-counter>`），Light DOM 宿主默认 `display: contents`，直接复用
浏览器原生 `customElements.define` 升级；彻底放弃 `<oe-c is="...">`
统一宿主方案（D7），不再保留为比较对象。Shadow Root 可选 open/closed，
仅经 `defineElement(Component, { root: 'shadow' })` 显式开启（D2 唯一逃生舱）。

## 调度

唯一水合策略词表由 protocol 的 `HydrationStrategy` 与 Router 实际调度器
拥有：`load`、`idle`、`visible`、`only`、`none`；Router 的
`IslandDeliveryStrategy` 在其上增加 `media`，由 sidecar 的 `media`
字段/查询提供媒体条件。策略只在 Router `openElement` sidecar 的 `hydrate`
字段声明；Element 根入口不导出 `HydrationStrategy`/`HYDRATION_STRATEGIES`，
JSX 类型也不承载 `hydrate`。独立 `defineElement` 与编译器推导的活组件就是
custom element，连接即运行，不需要 JSX hydrate 承诺。

缺 `requestIdleCallback` 自动回退 `setTimeout`。保留早期点击捕获回放，
确保原生表单与链接在 JS 到达前始终可用；`<Form>` 是渐进增强唯一公开 API，
`data-open-enhance` 仅内部 wire 属性（D5）。

## Claim 与生产自愈

生产保留最小结构校验（锚点/标签身份），杜绝翻译插件/密码管理器插入节点
后静默绑错；Dev 完整断言包进 `import.meta.env.DEV` 并在生产 tree-shake。
检出错位后按序 `scope.dispose()` 清理半成品订阅与嵌套子组件 → 优先局部
恢复 → 必要时重挂载并尽力保留表单草稿、焦点与选区；`closed` Shadow
Root 通过内部引用恢复；上报完整 `RuntimeErrorEvent` 遥测
（code/phase/message/cause/recoverable）。恢复必须避免重复监听与遗留订阅。

恢复边界是内部容错契约，不是公共 API：不暴露恢复入口，也不在 API 层承诺
根/尾可恢复。

- 仅**首次 connected** 的借用 DOM/SSR 投影、且错位是**中间位置（路径不是
  `/0`）的 `element-tag` mismatch** 才进入自愈：先在演练通过的候选上局部
  删除错位元素并重新 claim；局部无法证明可恢复时，才清理并 remount 宿主。
- 以下情形一律 fail closed（清理半成品订阅后抛出原始编码错误，不改写已借用
  DOM、不 remount）：`/0` 根位置错位（根标签 identity 不符，或根开头额外
  节点把首个期望节点挤离 `/0`）；尾部额外节点（`extra node`）、缺失节点、
  静态属性/文本/列表锚点/命名空间等非 `element-tag` mismatch；已成功投影后
  的重连（再次 claim）；嵌套 claim region 的内部失败；宿主已断开连接。
- 恢复成功与失败分别以 `RuntimeErrorEvent` 的 `CLAIM_RECOVERED` /
  `CLAIM_RECOVERY_FAILED`（phase `claim`，`recoverable` 为 true/false）上报。

## 发布组件与环境底线

默认分发 TSX 源码包；预编译包用 `abiVersion: 1` + SemVer 范围校验，
Beta 期显式覆盖 prerelease 范围（如 `>=1.0.0-beta.3 <1.0.0`），同步验证
生成 helper、HTML marker 与 manifest schema。

含 Vite 8 工具链的包声明 `engines.node: ">=22.12.0"`；服务端路由初始化
前统一执行 `URLPattern` polyfill；`./client` 零 polyfill（原生 Navigation
API + `hash` 模式，无 History API 回退）；MPA 对 Navigation API 做特性
检测渐进增强。

## HTTP 层（D6）

Beta 3 保留内部 Hono 封装：Hono 在 `wintercg.ts` 内部、默认开，由 OE
封装一层。默认对外严格暴露纯 WinterCG 门面——中间件
`(request, next) => Promise<Response>`、处理器 `Request`/`Response`；
零 Hono 类型泄漏，默认模板与应用不依赖 Hono。`@openelement/router/hono`
仅作为应用自有 Hono app 的显式 opt-in adapter 保留（`--http=hono` 是唯一
声明 Hono 的显式模式），是唯一命名 Hono 类型的公开子路径，生成入口与默认
模板不引用它。未来 1.0 前可在不破坏公开 API 的前提下随时内部替换引擎。
中间件位置与静态页护栏见 [01 目录与路由](./01-directory-and-routing.md)（D3/D4）。
