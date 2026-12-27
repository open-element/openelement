# Beta 3 草案 · 运行时与水合

## 运行时边界

Element 负责信号、生命周期、模板挂载、claim 和节点更新。表单关联与 Context 按实际使用引入。共享运行时的目标上限为 6 KB gzip。账本另报单组件生成代码、整页可达 JS、相同与不同组件的实例规模、HTML 原始和压缩体积及 DOM 节点数。

静态组件输出 HTML。活组件通过自主 Custom Element 标签建立升级边界。标签确定性、注册冲突、多版本与重连行为由原型验证。统一宿主方案保留为比较对象。Shadow Root 可选择 open 或 closed。

## 调度

调用处选择 `load`、`idle`、`visible`、`client-only` 或 `{ media: string }`。缺少空闲调度 API 时回退到定时器。可见性和媒体查询 API 的缺失处理须明确。资源加载失败应上报并允许重试。验证水合前点击、输入及原生导航，保留必要的早期事件捕获与回放。

## Claim 与恢复

生产保留验证目标身份所需的最小锚点和标签检查。开发模式增加完整属性、命名空间及结构诊断。检查失败后清理已创建的订阅和监听器，优先局部恢复。必要时重挂载宿主并尽力保留表单草稿、焦点和选区。关闭的 Shadow Root 通过拥有它的内部引用恢复。

恢复必须避免重复监听、遗留订阅和重复子元素。遥测包含 code、phase、message、cause 和 recoverable。测试外部插入节点、属性修改、嵌套列表及恢复失败。

## 发布组件

默认分发 TSX 源码。预编译组件包使用版本化 manifest、ABI、helper 集和 HTML 标记协议。兼容性同时检查运行时版本范围与 ABI。Beta 范围须显式包含预发布版本，不能直接使用 `^1.0.0` 匹配 `1.0.0-beta.3`。独立消费者验证失败时拒绝加载。

Node 支持下限目标为 22.12，受 Vite 8 约束。纯 HTTP 入口按实际依赖单独验证。所有服务端路由表在创建前完成 URLPattern 能力检测与必要的 polyfill 初始化。MPA 增强缺少 Navigation API 时使用原生导航，独立客户端路由支持显式 hash 模式。

## HTTP 层

服务端 HTTP 组合默认由 Hono 承担：Hono 在 WinterCG 内部、默认开，由 OE 封装一层。作者与生成代码只见 WinterCG 形状——中间件为 `(request, next) => Promise<Response>`，处理器为 `Request`/`Response`；Hono 的 `Context`、中间件类型与应用对象不进入公开 API、不出现在生成代码的作者契约里。`@openelement/router/hono` 适配入口保留给需要与既有 Hono 应用互操作的消费者，属于显式选择，不是默认作者面。
