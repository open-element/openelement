# Beta 3 规范 · 编译器语法与组件推导

本页是[锁稿](../architecture/beta3-spec.md)（Single Source of Truth）第五节的
拆分规范；冲突时以锁稿 D1–D8 为准。

## 编译与诊断

单一无状态纯函数入口：TSX 源码 → Parser & Validator → ComponentIR →
SSR 代码、可选客户端代码、账本记录与诊断。严禁进程级全局可变诊断缓存；
每次调用独立，开发服务器与并行构建不得共享诊断缓冲区。

## 诚实的语法子集边界（D1）

openElement 是 TSX 兼容的编译器，不是 TSX 方言，也不是 React 运行时：
无 Virtual DOM，不支持 React hooks（`useState`/`useEffect`/依赖数组），
写进来编译器直接报错并指路信号。**诚实划界**：绝不宣称「任意命令式
React 代码照单全收」。

- 放开：纯工具函数、模块级函数与无状态逻辑允许完整命令式 JS
  （`if`、循环、早返回），组件内外均可。
- 约束（仅组件体内涉及响应式状态的控制流，可验证子集硬约束）：
  - `OE-GRAMMAR-001`：响应式状态上禁止条件提前 `return`，提示改 JSX 三元/`&&`；
  - `OE-GRAMMAR-002`：禁止模板读取可变 `let` 重赋值，提示改 `signal()`/`computed()`；
  - `OE-GRAMMAR-003`：`.map()` 缺 `key` 报错，数组 `index` 作 `key` 发警告；
  - `OE-SECURITY-001`：`html={...}` 传非 `TrustedHtml`、URL 槽位传静态
    危险协议（`javascript:`/`vbscript:`）；动态 URL 由运行时安全谓词兜底。

`effect`/`onConnect`/`onDispose` 仅客户端运行，SSR 静默跳过。所有编译
报错强制附 Source Map 行列号与 `{ code, loc, reason, fix }` 四元组。

逃生舱唯一收口（D2）：第二层只有 `defineElement(Comp, options)`；
`definePage`、`defineIslandConfig`、`defineConfig`、`openPipeline`
彻底删除，零兼容债，不是「放宽或可选仪式」。

## 两层活/静推导

第一层文件内分析：检测本地响应式/生命周期原语、JSX 客户端事件与
`defineElement(..., { island: true })`。保持「调用 `signal()` 即判活」，
不做跨闭包写入逃逸分析；只读信号仅 Dev 提示警告。

第二层模块边界分析：读取被导入组件的编译元数据/manifest，确定活/静
身份、根模式与 props 序列化契约。无法静态证明的外部调用明确报错或要求
显式 `defineElement(..., { island: true })`，绝不静默判静。

活组件宿主锁定独立自主 Custom Element 标签（如 `<oe-counter>`，D7），
直接复用原生 `customElements.define`/`whenDefined` 升级；彻底放弃
`<oe-c is="...">` 统一宿主方案，不再作为比较对象保留。静态组件无宿主
标签、0 B JS。静态父组件可以包含活子组件。

## 序列化与账本

跨水合边界 props（`OE-ISLAND-001`）：允许基础类型、纯对象、数组、
`Date`、`URL`；`undefined`、`NaN`、`Infinity`、`Map`/`Set`、`toJSON()`、
自定义类实例、函数、`Symbol`、`BigInt`、循环引用须有明确规则并校验，
配套运行时兜底。Dev 期单组件序列化 props 超 16 KB 警告。

每次生产构建输出 `dist/oe-ledger.json` 并接入 `budgets` 门禁：共享运行时
基座 gzip、每路由 render 模式/HTML 体积/DOM 节点数/整页可达 JS 闭包、
每活组件 file/reason（精确行号）/hydrate/root/propsBytes/chunkGzipBytes。
