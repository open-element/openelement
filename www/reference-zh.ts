/**
 * Chinese summaries for the generated API reference. Keyed by
 * `<entry>::<symbol>` so duplicate symbol names across subpaths stay distinct.
 * The English JSDoc remains the source signature/contract; these are concise
 * localized reading summaries for `/zh/reference/`.
 */
export const ZH_SYMBOL_DESCRIPTIONS: Readonly<Record<string, string>> = {
  // ── @openelement/element ─────────────────────────────────────────────
  '@openelement/element::attachContextProvider':
    '提供一个普通协议值，提供方 Signal 保持 OE 私有；返回的句柄独占一条提供方记录。同一宿主重复调用会先释放旧记录（监听器与映射），释放操作幂等。',
  '@openelement/element::batch': '把多次 signal 写入合并为一个响应式事务发布。',
  '@openelement/element::computed': '创建一个带品牌标记的派生 signal。',
  '@openelement/element::Context': '带类型的上下文 token：协议标识 `key` 加上默认值。',
  '@openelement/element::createContext': '创建在提供方与消费方元素之间共享的带类型上下文 token。',
  '@openelement/element::DefinedElementComponent':
    '由 `defineElement` 标记并携带元素选项的组件类型；编译期品牌是幻影属性，运行时单独校验信任，品牌不随序列化保留。',
  '@openelement/element::defineElement':
    '为 Element Vite 编译器声明一个组件（Layer-2 逃生舱：用于可发布组件包的公开契约或显式 tag 覆盖）。',
  '@openelement/element::DefineElementOptions':
    'Layer-2 `defineElement` 逃生舱选项。Beta 4 将包装器限定为外部 Web Component 契约元数据：公开 tag、默认水合策略、attribute/反射映射与显式存活性标记；不接受 `styles` 字段，请在模块中显式导入 CSS 或使用平台 CSS（`::part()`、自定义属性）。',
  '@openelement/element::effect': '追踪副作用依赖并返回其清理函数。',
  '@openelement/element::ElementPropertyOption':
    '`defineElement` 的逐属性 attribute 映射与反射选项。',
  '@openelement/element::emit':
    '编译器识别的 EVENT-DISPATCH intrinsic：在编译组件的宿主元素上派发原生 `CustomEvent`，编译器直接降级为 `host.dispatchEvent(new CustomEvent(...))` 并返回布尔结果，不引入共享运行时字节；在编译管线外调用会 fail closed。',
  '@openelement/element::EmitOptions': '编译器擦除的 `emit` intrinsic 选项。',
  '@openelement/element::errorCodes': 'Element 暴露的稳定诊断标识列表。',
  '@openelement/element::ErrorTelemetryHook': '接收每次上报的 `OpenElementError` 的错误遥测回调。',
  '@openelement/element::formatError': '把任意抛出的值格式化为人类可读字符串。',
  '@openelement/element::LifecycleEnv': '生命周期回调环境：宿主元素、中止信号与自定义状态集合。',
  '@openelement/element::onConnect':
    '编译器识别的连接 intrinsic：在生成元素的每次连接（首次挂载与每次重连）运行，并在断开时执行可选清理函数；可接收一个 `env` 参数（`env.host` 与断开开始时中止的 `env.signal`）；编译期擦除，运行时调用 fail closed。',
  '@openelement/element::onDispose':
    '编译器识别的销毁 intrinsic：在生成元素实例销毁时恰好运行一次（晚于该次连接的清理），`env.signal` 是实例生命周期销毁信号且进入回调时已中止；运行时调用 fail closed。',
  '@openelement/element::onError':
    '编译器识别的错误 intrinsic：单个生成元素的作者侧错误边界，捕获连接/claim/挂载、更新写入与事件处理器逃逸的值；回调收到宿主、生命周期信号、自定义状态与原始 `error`，只影响错误是否继续逃逸，且仅在客户端运行。',
  '@openelement/element::onPropertyChange':
    '编译器识别的变更 intrinsic：在已声明属性提交新值后运行（attribute 或 property 写入），初始化时不运行；事件包含 `{ host, signal, name, value }`。',
  '@openelement/element::OpenElementError':
    '携带稳定 code、severity、phase 与可恢复性约定的框架错误类型。',
  '@openelement/element::provideContext':
    '编译器识别的提供方 intrinsic：向子树提供 `context` 的当前值（第二个参数是取值 thunk，连接及声明属性提交后重新求值，经 WCCG `context-request` 发布，最近祖先胜出）；编译期擦除，运行时调用 fail closed。',
  '@openelement/element::ReadonlySignal': '只读 signal 协议，用于 computed 派生值。',
  '@openelement/element::ref':
    '编译器识别的节点句柄工厂：为组件内一个原生 DOM 节点声明 `ref` 句柄；句柄在元素生命周期内保持同一对象，`.current` 在挂载时写入、脱离时清空，可选回调在 attach/detach 时通知；它不是响应式源，只可用于模板 `ref` 属性表达式；编译期擦除，运行时调用 fail closed。',
  '@openelement/element::RenderError': '可恢复的渲染期错误，携带失败组件路径与标签。',
  '@openelement/element::reportError':
    '把 `OpenElementError` 上报给遥测钩子；未安装钩子时回退到 `console.error`。',
  '@openelement/element::RootMode':
    '根渲染模式：Light DOM、开放 Shadow DOM（`shadow`）或封闭 Shadow DOM（`closed`）。',
  '@openelement/element::RuntimeErrorEvent':
    '运行时失败的公开遥测视图（含 code、phase、message、cause 与 recoverable）。',
  '@openelement/element::setErrorTelemetryHook':
    '安装进程级错误遥测钩子；槽位单所有者，后一次安装替换当前钩子而非叠加，返回的取消函数只移除自己的注册。',
  '@openelement/element::signal': '创建 Element 暴露的带品牌标记的可写 signal。',
  '@openelement/element::Signal': '接受可写或只读 signal 的 API 使用的联合别名。',
  '@openelement/element::trustedHtml':
    '把 HTML 字符串标记为可信，供显式 `innerHTML` 接收点使用（信任不随序列化保留）。',
  '@openelement/element::TrustedHtml': '不透明能力类型，标记应用已明确审核为可信的 HTML。',
  '@openelement/element::untrack':
    '在不把槽位读取加入外层写入订阅的情况下运行分支或条目构建，供生成的条件刷新与分支依赖隔离使用。',
  '@openelement/element::useContext':
    '编译器识别的消费方 intrinsic：声明组件对 `context` 的追踪消费，返回持久的只读 signal（无提供方时读取上下文默认值）；在模板槽位或事件处理器中读取 `.value` 可见最新值；编译期擦除，运行时调用 fail closed。',
  '@openelement/element::useFormInternals':
    '调用编译器 intrinsic 取得宿主元素的平台 `ElementInternals` 实例，并自动生成 `static formAssociated = true`；在编译管线之外调用会 fail closed。',
  '@openelement/element::useHost':
    '编译器识别的宿主访问 intrinsic：返回本组件实例拥有的宿主 `HTMLElement`（与生命周期回调的 `env.host` 同一事实）；读取非响应式、无需清理；编译期擦除，运行时调用 fail closed。',
  '@openelement/element::WritableSignal': 'openElement 集成使用的可写 signal 协议。',

  // ── @openelement/element/jsx-runtime ─────────────────────────────────
  '@openelement/element/jsx-runtime::Fragment':
    '仅用于类型检查的 fragment 标记；运行时执行会 fail closed。',
  '@openelement/element/jsx-runtime::IslandHydrateStrategy':
    'ADR-0207 §4 的调用点水合覆盖：live 交互岛 JSX 调用点上的 `hydrate`（`load` | `idle` | `visible` | `only`）为编译器保留属性，编译期消费且不会泄漏给组件 props。',
  '@openelement/element/jsx-runtime::jsx': '仅用于类型检查的 JSX 工厂；运行时执行会 fail closed。',
  '@openelement/element/jsx-runtime::JSX': 'TypeScript 自动 JSX 转换使用的 JSX 类型接口。',
  '@openelement/element/jsx-runtime::jsxs': '仅用于类型检查的 JSX 工厂；运行时执行会 fail closed。',

  // ── @openelement/element/jsx-dev-runtime ─────────────────────────────
  '@openelement/element/jsx-dev-runtime::Fragment':
    '仅用于类型检查的 fragment 标记；运行时执行会 fail closed。',
  '@openelement/element/jsx-dev-runtime::JSX': 'TypeScript 自动 JSX 转换使用的 JSX 类型接口。',
  '@openelement/element/jsx-dev-runtime::jsxDEV':
    '仅用于类型检查的开发 JSX 工厂；运行时执行会 fail closed。',

  // ── @openelement/element/html ────────────────────────────────────────
  '@openelement/element/html::__h':
    '构造单个元素的 HTML（编译模板 ABI）；`attrs` 值按线上真实语义处理（`true` 输出布尔属性，`false`/`null`/`undefined` 省略，`class`/`style` 数组与记录按序列化器规则转换），`innerHTML` 保留键是可信 HTML 接收点且值必须带 `trustedHtml` 品牌。',
  '@openelement/element/html::__t':
    '按序列化器的显示与转义规则转义动态文本，并在强制转换前拒绝 thenable。',
  '@openelement/element/html::createDocumentStyleResources': '创建本次渲染的文档级样式表资源集合。',
  '@openelement/element/html::documentStreamParts':
    '同样的文档序列化边界，只保留 body 包装开启，用于流式输出。',
  '@openelement/element/html::DocumentStyleResources':
    '一次服务端渲染发现的文档级样式表资源集合；作为编译序列化器与文档序列化器之间的唯一载体，每次渲染独立创建，不会跨页共享。',
  '@openelement/element/html::escapeAttr':
    '转义 HTML 属性值；委托给 `escapeHtml` 共享五字符替换约定，非字符串输入返回空字符串。',
  '@openelement/element/html::escapeAttrValue':
    '把值转义为双引号属性值，未知属性值会先经 `String()` 转换。',
  '@openelement/element/html::escapeHtml':
    '转义字符串以安全用于 HTML 文本或单/双引号属性；不含 HTML 特殊字符时原样返回且零分配。',
  '@openelement/element/html::isComponentStyleHref':
    '判断 href 是否符合框架组件样式表地址形状（站内绝对路径或绝对 http(s) URL，且无空白或标记敏感字符），供 DSD 模板与文档 head 统一使用。',
  '@openelement/element/html::renderToString': '把生成组件及其已准入的嵌套宿主渲染为 HTML。',
  '@openelement/element/html::SafeHtml': '已进行 HTML 转义的字符串品牌类型（可安全用于文本内容）。',
  '@openelement/element/html::trustedHtml':
    '把 HTML 字符串标记为可信，供显式 `innerHTML` 接收点使用（信任不随序列化保留）。',
  '@openelement/element/html::TrustedHtml': '不透明能力类型，标记应用已明确审核为可信的 HTML。',
  '@openelement/element/html::UnsafeHtml': '故意保留为原始/不可信 HTML 的字符串品牌类型。',
  '@openelement/element/html::wrapInDocument':
    '把已渲染 HTML 包装为完整 HTML 文档：添加 DOCTYPE、head（title、meta、preload）与 body，支持 CSP nonce 与开发脚本。',

  // ── @openelement/element/vite ────────────────────────────────────────
  '@openelement/element/vite::analyzeGeneratedComponentModule':
    '分析单个作者模块以构建宿主的跨模块配方图；保留生命周期准入（根组件可携带生命周期 intrinsic），并丢弃前端自身诊断，由转换阶段统一报告。',
  '@openelement/element/vite::analyzeModuleSemantics':
    '解析单个模块源码并报告编译器边界与 Vite 图适配器使用的语义事实；纯函数、不从磁盘解析导入，非法或外部语法不会抛错；默认只识别 Element 注册工厂，其他包需宿主注入词汇描述符。',
  '@openelement/element/vite::ClassCandidateRegistry':
    '单个所有者的类候选事实注册表：创建它的构建或开发服务器是唯一写入方，样式表发射器是唯一读取方。',
  '@openelement/element/vite::clearCompilerDiagnostics':
    '清空已记录的编译器诊断信封而不读取，供新一轮构建开始前保持卫生。',
  '@openelement/element/vite::compiledArtifactClassCandidates':
    '返回一个已编译产物模块准入的类候选；模块不携带发射事实时返回 undefined。',
  '@openelement/element/vite::CompiledElementError':
    'Vite 插件与编译器测试使用的编译器诊断错误形态（携带带位置诊断列表）。',
  '@openelement/element/vite::compiledElementPlugin':
    '`open:compiled-element` Vite 插件：在 `enforce: pre` 运行以先于 Vite 自身降级看到作者 TSX，编译各准入车道拥有的模块，其余模块保持不变。',
  '@openelement/element/vite::CompiledElementPluginOptions': '`compiledElementPlugin` 的选项。',
  '@openelement/element/vite::compileGeneratedElementCrossModuleIfAdmitted':
    '跨模块入口：在宿主提供 site 事实并附带跨模块解析器时，把模块编译为生成的原生元素。',
  '@openelement/element/vite::compileGeneratedElementIfAdmitted':
    '公共准入入口：仅当宿主提供了该模块的 site 事实时，把模块编译到生成的原生元素车道；签名由发布接口快照固定，不接受跨模块解析器。',
  '@openelement/element/vite::compileGeneratedRecipeModuleIfAdmitted':
    '编译宿主准入的单个配方模块；不属于该车道时返回 null，车道拒绝则抛出带作者位置的 `CompiledElementError`。',
  '@openelement/element/vite::compileServerComponentIfAdmitted':
    '宿主构建准入桥：当模块属于服务端函数组件车道时编译它；已退役类装饰器、无候选 JSX 或普通脚本返回 null，接近但不符合单返回形状的函数按 `OEC9032` fail closed。',
  '@openelement/element/vite::componentManifestRows':
    '返回组件包清单中某个公开模块说明符的声明行（保持声明顺序）；为空表示清单未声明该模块，后续走未解析拒绝。',
  '@openelement/element/vite::createClassCandidateRegistry': '创建一个所有者的类候选注册表。',
  '@openelement/element/vite::diagnosticPluginError':
    '把编译器诊断投影为适配器错误形态；诊断列表为空时返回 null。',
  '@openelement/element/vite::element':
    '独立组件 Vite 插件；`element()` 与 `element(options)` 均受支持。',
  '@openelement/element/vite::ElementCompilerDiagnostic':
    '带源码位置的编译器诊断：稳定 OEC 代码、消息与源码范围。',
  '@openelement/element/vite::formatJson': '以带末尾换行的漂亮 JSON 格式序列化值。',
  '@openelement/element/vite::GeneratedComponentModuleAnalysis':
    '宿主导入图扫描与配方编译共享的函数前端分析结果：`components` 列出静态命名的函数导出，`imports` 按作者引用顺序列出作为 JSX 组件标签的静态导入绑定；无法分析时返回 null。',
  '@openelement/element/vite::GeneratedComponentModuleResolver':
    '宿主解析组件说明符的钩子；返回 null/undefined 表示保持拒绝。',
  '@openelement/element/vite::GeneratedElementSite':
    '路由器在交互岛转换前提供的 site 事实（含 tag），其余设置由编译器从模块的交互岛策略读取。',
  '@openelement/element/vite::GeneratedRecipeCycleFact':
    '宿主图扫描针对单个模块记录的循环依赖事实：`specifier`/`imported` 标识该模块参与的导入声明，`chain` 依次列出循环的稳定模块 id。',
  '@openelement/element/vite::GeneratedRecipeModuleAdmission':
    '宿主准入单个模块进入配方车道的事实：模块被编译为纯内容叶子并为每个准入组件冻结一个入口（无 shell 导入、无 descriptor、无默认导出、无 `customElements.define`）；`components` 限制准入组件列表，省略表示全部具名函数导出组件；`consumers`/`cycle` 是宿主图事实。',
  '@openelement/element/vite::GeneratedRecipeRootKind':
    '一个导入根的描述符根类型；配方模块的静态类 token 归属每个导入根类型对应的样式作用域（shadow 根用组件样式表，light 根用文档样式表）。',
  '@openelement/element/vite::IN_BUILD_RECIPE_MODULE_OPTIONS':
    '构建内配方车道准入策略；Vite 转换与客户端构建的服务端渲染样式发现必须使用同一准入策略，而预编译组件包生产者不使用它。',
  '@openelement/element/vite::installedPackageManifest':
    '返回已安装包的名称与版本；宿主无法解析或清单无可用版本时返回 undefined。',
  '@openelement/element/vite::installedPackageRoot':
    '返回从 `startDirectory` 向上的 `node_modules` 中找到的 `packageName` 已安装副本的包根目录（含 package.json 的 POSIX 路径），无法解析时返回 undefined。',
  '@openelement/element/vite::isJsxModuleId': '判断作者模块 id 是否具有带 JSX 的源码扩展名。',
  '@openelement/element/vite::ModuleSemanticFacts':
    '单个模块源码产出的、与打包器无关的语义事实：相对导入、准入的 intrinsic 绑定（编译元素装饰器、导出标签名、定义或引用的自定义元素标签）以及事件处理器绑定的事件名。',
  '@openelement/element/vite::ModuleVocabularyDescriptor':
    '宿主准入的一条模块扫描词汇：绑定身份（模块说明符 + 导出名，跟随别名）以及规范化调用该绑定所贡献的事实；纯数据，扫描无需了解调用方包词汇。',
  '@openelement/element/vite::nearestPackageRoot': '返回最近的、包含 package.json 的上级包根目录。',
  '@openelement/element/vite::normalizeSeparators': '统一路径分隔符并折叠重复分隔符。',
  '@openelement/element/vite::owningPackageName': '返回拥有该文件的最近 package.json 的包名。',
  '@openelement/element/vite::owningPackageRoot':
    '从文件出发解析其所属包作用域中名为 `packageName` 的包根（该作用域清单名称匹配时返回，否则 undefined）；`cache` 按一次构建记忆 POSIX 目录到结果的映射，仅对单个包名有效。',
  '@openelement/element/vite::packageNameAt':
    '返回在 `directory` 或其上级最近的 package.json 的包名。',
  '@openelement/element/vite::pathToTagName':
    '把文件路径转换为 kebab-case 自定义元素标签名：去掉前导 `./` 或 `/`、已知扩展名，把目录分隔符替换为连字符，并确保以字母开头且至少含一个连字符。',
  '@openelement/element/vite::postcss':
    '重导出的 PostCSS 模块入口，供样式处理与构建工具使用（无直接文档说明）。',
  '@openelement/element/vite::PostcssRoot': '为样式处理重导出的 PostCSS 根节点类型。',
  '@openelement/element/vite::prepareServerComponentImports':
    '通过异步宿主解析编译器的静态源码候选。',
  '@openelement/element/vite::readComponentManifest':
    '读取并校验 `componentManifest` 值（对照已安装包与本次构建解析的运行时），通过则返回 v1 文档，否则抛出带代码的 `CompiledElementError`；校验顺序为文档形状、schemaVersion、abiVersion、运行时包与版本范围、组件行、ABI v1 阶段集、包身份与行唯一性。',
  '@openelement/element/vite::recordCompilerDiagnostics':
    '记录一次编译失败的信封供构建退出报告（去重且有界）；同一位置同一代码同一消息只记一次。',
  '@openelement/element/vite::ResolvedServerComponentSource':
    '带已解析文件名的作者源码，文件名决定其语法类型。',
  '@openelement/element/vite::stableModuleId':
    '模块的编译期源码身份：把绝对 Vite id 转为项目相对 POSIX 路径，避免 Part Program 与 source map 嵌入构建机路径；项目根与工作区根作为显式锚点，Windows 上做大小写折叠比较。',
  '@openelement/element/vite::takeCompilerDiagnostics':
    '取出并清空已记录的诊断信封，构建退出只读取一次。',
  '@openelement/element/vite::transformIslandSource':
    '向源码注入交互岛元数据标记，仅转换 islands 目录内文件；标签名从文件路径推导并规范化为合法自定义元素名。',
  '@openelement/element/vite::UNKNOWN_COMPONENT_DIAGNOSTIC_CODE':
    '单个已编译模块无法解析 JSX 标签时使用的统一诊断代码常量；Router 的交互岛样式准入共用同一常量，避免跨包复制字面量。',
  '@openelement/element/vite::witnessComponentEntry':
    '产物见证校验：声明的 `entry` 必须在已编译模块静态文本中以导出的 `const` 绑定到 `Object.freeze({ ... })`，成员恰为声明的阶段成员加 `source` 标签，且每个阶段值都指向不可变的模块级函数/常量；不满足时在打包前给出带代码的组件包诊断。',

  // ── @openelement/element/package ─────────────────────────────────────
  '@openelement/element/package::buildComponentPackage':
    '把组件包构建到 `options.outDir`；同步构建、无 watcher，暂存目录原子重建，失败时保留上一版输出且不留下半成品。',
  '@openelement/element/package::BuiltComponentPackage':
    '生产方返回的暂存包结果（同步调用，无 watcher）。',
  '@openelement/element/package::ComponentManifest':
    '包 `./manifest` 模块的 `componentManifest` 命名导出；v1 消费方精确匹配 `schemaVersion` 与 `abiVersion`，未知字段被忽略（只允许增量演进）。',
  '@openelement/element/package::ComponentPackageBuildOptions':
    '生产方输入：组件库根目录与暂存发布根目录。',

  // ── @openelement/element/css-modules ─────────────────────────────────
  '@openelement/element/css-modules::*.css':
    '通过 tsconfig `types` 加载的环境 CSS 模块声明；默认导出为浏览器或 SSR shim 提供的 `StyleSheetLike`。',

  // ── @openelement/router ──────────────────────────────────────────────
  '@openelement/router::Action': '路由 action：处理页面路由的表单提交。',
  '@openelement/router::ACTION_FETCH_HEADER':
    '选择 action 响应通道的请求头：`true` 标记程序化调用并选择序列化的 ActionResult 联合；`enhance` 标记内置 morph 增强并选择与无 JS 路径相同的完整 HTML 响应。',
  '@openelement/router::ActionContext': 'action 上下文：loader 上下文加上提交的 `formData`。',
  '@openelement/router::ActionData': 'action（或具名 actions）返回给页面的数据类型。',
  '@openelement/router::ActionFailure': '`fail(status, data)` 返回的带类型预期失败结果。',
  '@openelement/router::ActionOutcome':
    'action 返回值经分类后的可辨识联合：`success` 携带 action 数据，`failure` 携带 HTTP 状态与载荷，`redirect` 携带经过校验的 3xx 目标。',
  '@openelement/router::ActionResult':
    '返回给 JavaScript 表单增强路径的线上形状：成功时以 `{ type: "redirect" }` 指向 PRG 目标（非 GET 成功写入一律 303），错误结果以 RFC 9457 Problem Details 表达，不属于该联合。',
  '@openelement/router::classifyActionResult':
    '对 action 返回值做规范的应用级分类：`redirect(...)`（带安全 Location 的 3xx Response）归类为 `redirect`，其他 Response 以 `INVALID_ACTION_RESPONSE` fail closed。',
  '@openelement/router::createRequestContext': '从平台请求事件构建规范的 OpenElement 请求上下文。',
  '@openelement/router::CreateRequestContextOptions':
    '从平台请求事件构建 `OpenElementRequestContext` 的输入。',
  '@openelement/router::ErrorBoundaryProps':
    '`_error.tsx` 错误边界接收的 props：失败状态（未捕获的 loader/action/渲染失败为 500）与捕获到的失败值。',
  '@openelement/router::errorCodes': 'Router 暴露的稳定诊断标识列表。',
  '@openelement/router::fail':
    '返回带 HTTP 4xx 状态与带类型数据载荷的结构化 action 失败（永不抛出）。',
  '@openelement/router::Form':
    '页面编译器把 `<Form>` 降级为原生 `<form>` 并附加可选增强标记 `data-open-enhance`；运行时直接调用说明路由源码未经过 OpenElement Vite 插件编译。',
  '@openelement/router::FormProps':
    '`<Form>` 组件的 props（`method`、`action`、`enctype`、`enhance`、`class`、`children`），是唯一的公开表单 API。',
  '@openelement/router::isActionFailure':
    '`OpenElementActionFailure` 的类型守卫，兼容跨 realm 的鸭子类型形状。',
  '@openelement/router::IslandConfig': '单个交互岛的渲染与客户端交付配置。',
  '@openelement/router::IslandDeliveryStrategy': '适配器拥有的浏览器交付策略，包含媒体查询准入。',
  '@openelement/router::IslandPropertyConfig':
    '交互岛带类型 props 无法表达的逐属性平台事实（反射、attribute 映射与初始默认值）；数组、对象和 `trustedHtml` 必须 `attribute: false` 且给出显式默认值。',
  '@openelement/router::isOpenElementNotFound':
    '`OpenElementNotFound` 的类型守卫，兼容跨 realm 的鸭子类型形状。',
  '@openelement/router::isOpenElementRedirect':
    '`OpenElementRedirect` 的类型守卫，兼容跨 realm 的鸭子类型形状；仅信任自有数据描述符，不触发 getter，可防止 Proxy/原型伪造。',
  '@openelement/router::json': '返回带标准 `ResponseInit` 选项的 JSON `Response`。',
  '@openelement/router::JsonValue':
    '结构化数据通道允许的完整 JSON 值集合（原始值、数组、普通对象，全部只读）；拒绝函数、`undefined`、bigint、symbol、类实例、Date、Map 与 Set。',
  '@openelement/router::Loader': '路由 loader：为页面路由获取数据。',
  '@openelement/router::LoaderContext':
    'loader 上下文：请求信息、locale 与可写 `responseHeaders`。',
  '@openelement/router::LoaderData': 'loader 返回给页面的数据类型，已剔除 `Response` 短路分支。',
  '@openelement/router::notFound': '抛出 `OpenElementNotFound` 以渲染 404 路径。',
  '@openelement/router::OpenElementActionFailure':
    'action 的预期失败通道：校验失败返回 `fail(status, data)` 而非抛出，让服务端以 4xx（422）重渲染表单并回显提交值。',
  '@openelement/router::OpenElementBuildConfig': '构建输出开关。',
  '@openelement/router::OpenElementDirsConfig':
    '源码根目录配置（`dirs` 中的 `routes`/`islands`/`components` 等）。',
  '@openelement/router::OpenElementHeadConfig':
    '文档 head 通道；只接受结构化字段并经过 URL/属性校验器，原始 HTML 字符串无法进入；字体预加载、图标、feed 链接与内联 CSS 属于 `app/head.tsx` 约定。',
  '@openelement/router::OpenElementHeadScript':
    '`head.scripts` 接受的单个结构化 `<script src>` 描述符。',
  '@openelement/router::OpenElementI18nConfig': '带 locale 前缀构建的语言配置。',
  '@openelement/router::OpenElementNotFound':
    '从 loader 抛出以渲染路由 404 路径的 not-found 信号。',
  '@openelement/router::OpenElementRedirect':
    '从 loader/action 抛出以用 HTTP 重定向短路渲染的重定向信号。',
  '@openelement/router::OpenElementRequestContext': '各应用请求适配器共享的宿主无关请求上下文。',
  '@openelement/router::PageHead':
    '路由模块 `head` 导出或页面描述符声明的页面 `<head>` 语义：可为静态对象，或由内部 head 解析器在序列化前根据请求上下文逐次解析；包含结构化元数据与类型化 JSON-LD 通道。',
  '@openelement/router::PageProps':
    '页面组件接收的 props：loader 数据、action 数据、`params` 与 `locale`。',
  '@openelement/router::PROBLEM_JSON_MEDIA_TYPE':
    'RFC 9457 action 错误通道的媒体类型 `application/problem+json`。',
  '@openelement/router::ProblemDetails':
    'RFC 9457 Problem Details 文档：action 错误通道以此替代自定义 `{ type: "error", ... }` JSON，使 HTTP 工具能原生识别失败。',
  '@openelement/router::redirect':
    '构造重定向 `Response`（设置 `Location`、空响应体）；loader 保留给定状态，POST action 把允许的 3xx 统一转为 303（PRG）；目标必须是以单个 `/` 开头的根相对路径或绝对 http(s) URL。',
  '@openelement/router::RouteRequestContext': 'loader 与 action 共享的请求数据。',
  '@openelement/router::ServerRouteContext': '规范的请求时/SSG 服务端路由上下文。',
  '@openelement/router::ServerRouteMetadata':
    '传给请求时（`render = "dynamic"`）路由 loader 的上下文：服务端 Web 标准请求、匹配的参数、宿主环境与平台对象。',
  '@openelement/router::StructuredDataEntry':
    '单份结构化数据文档（如 schema.org BlogPosting 的 JSON-LD 节点）；值只能是 JSON 数据，不能是 HTML 字符串。',

  // ── @openelement/router/vite ─────────────────────────────────────────
  '@openelement/router/vite::AdapterContext':
    '提供给应用适配器的构建/开发上下文；`addWatchFile(path)` 只应声明适配器读取的真实用户源文件或目录，不要传适配器生成产物以免触发 HMR 自循环。',
  '@openelement/router/vite::ArtifactInfo': '单个产物文件的大小信息。',
  '@openelement/router/vite::buildApp':
    '通过 Vite 8 支持的 builder 边界构建 OpenElement 应用；使用 `createBuilder()` + `builder.buildApp()` 在顶层按序编排扫描、客户端交互岛与样式表、SSR/SSG 三个阶段。',
  '@openelement/router/vite::BuildLedger': '已完成生产构建的不可变测量账本。',
  '@openelement/router/vite::BuildManifest': '完整构建清单摘要。',
  '@openelement/router/vite::finalizeStaticOutput':
    '完成独占的 `oe build --publish-partial` 流水线并返回已校验的公开根目录；同步生产方返回相对于输出目录的额外文件。',
  '@openelement/router/vite::FrameworkOptions':
    '适配器选项：在 Element 选项之上扩展仅构建期使用的交付声明，Element 包本身不感知 Vite/SSG 策略。',
  '@openelement/router/vite::httpApp': '通过 `oe dev`、`oe build` 与 `oe start` 运行请求时应用。',
  '@openelement/router/vite::HttpAppOptions':
    '`httpApp` 选项：路径相对于 Vite 项目根；单个字符串 `client` 作为 `/client.js` 提供。',
  '@openelement/router/vite::IMMUTABLE_CACHE_CONTROL':
    '唯一长期缓存值（`public, max-age=31536000, immutable`），只有内容哈希 URL 可以使用。',
  '@openelement/router/vite::openElement':
    '创建完整的 OpenElement Vite 插件集合：路由管线、SSG 与交互岛。',
  '@openelement/router/vite::OpenElementAdapter':
    'Router 适配器的公开扩展契约（生命周期与执行顺序：`virtualRoutes`、`transformHead`、`onBuildComplete` 与开发文件监听/失效规则）。',
  '@openelement/router/vite::OpenElementBuildContext':
    '构建共享可变状态：解析后的框架选项、阶段元数据、子插件数据槽以及生产计划与产物记录。',
  '@openelement/router/vite::OpenElementI18nContextOptions':
    '经构建上下文传给 i18n 集成的 locale 选项。',
  '@openelement/router/vite::OpenElementI18nOptions':
    '项目 locale 声明：在每个额外 locale 前缀下展开静态与动态路由，并向页面 head/props 与布局导航传递解析后的 locale；省略即单语言站点。',
  '@openelement/router/vite::OpenElementOptions':
    '`openElement()` 统一 Vite 入口的选项，是框架配置的唯一归属（路由、交互岛、head、样式、中间件与构建输出）；省略项由文件约定补默认值。',
  '@openelement/router/vite::ResolvedTailwindOptions':
    '解析后的 Tailwind 预设选项：按声明顺序排列的样式来源。',
  '@openelement/router/vite::REVALIDATE_CACHE_CONTROL':
    '唯一需重新校验的缓存值（`no-cache`），用于 HTML 文档与作者公开文件。',
  '@openelement/router/vite::RouteHeadContext':
    '每次页面渲染时传给 `OpenElementAdapter.transformHead` 的上下文。',
  '@openelement/router/vite::SpeculationRulesOptions': 'SSG 后处理使用的 Speculation Rules 配置。',
  '@openelement/router/vite::SsgBehaviorOptions':
    '面向用户的 SSG 构建行为开关（`OpenElementOptions["ssg"]`）。',
  '@openelement/router/vite::TailwindOptions':
    'Tailwind 选项；`tailwind: true` 使用默认主题与包内源码，显式启用时包含 Preflight。',
  '@openelement/router/vite::VirtualRouteDecl':
    '由适配器提供源码模块的虚拟路由声明；`moduleId` 必须是 Vite 可解析的模块 id（虚拟 id、绝对文件路径或生成的 `.tsx` 模块），`type` 默认为 page。',

  // ── @openelement/router/vite/http ────────────────────────────────────
  '@openelement/router/vite/http::httpApp':
    '通过 `oe dev`、`oe build` 与 `oe start` 运行请求时应用。',
  '@openelement/router/vite/http::HttpAppOptions':
    '`httpApp` 选项：路径相对于 Vite 项目根；单个字符串 `client` 作为 `/client.js` 提供。',

  // ── @openelement/router/lit ──────────────────────────────────────────
  '@openelement/router/lit::createLitSsrAdapter':
    '创建可复用的 Lit T2 SSR 适配器，支持模块预加载与按标签渲染。',
  '@openelement/router/lit::LitElementAttributes':
    '`LitSsrAdapter.renderElement` 接受的自定义元素属性映射。',
  '@openelement/router/lit::LitSsrAdapter':
    '缓存已预加载 Lit / Web Awesome 元素模块的有状态适配器。',
  '@openelement/router/lit::LitSsrOptions': '控制单次 Lit T2 SSR 渲染调用的选项。',
  '@openelement/router/lit::LitSsrResult':
    '服务端渲染 Lit 模板或自定义元素的结果（含 `html`、`tier` 与可选 `fallbackReason`）。',
  '@openelement/router/lit::LitSsrRuntime':
    '可注入的 Lit SSR 运行时接缝（默认使用可选依赖 `@lit-labs/ssr`）。',
  '@openelement/router/lit::LitSsrTier':
    'Lit SSR 渲染调用达到的 Web Component 准入等级（`T2` 或 `T0`）。',
  '@openelement/router/lit::LitTemplateLike':
    '与 Lit `TemplateResult` 匹配的结构形状，避免 `.d.ts` 直接耦合 `lit`。',
  '@openelement/router/lit::renderLitSsr': '在服务端把 Lit 模板渲染为声明式 Shadow DOM HTML。',
  '@openelement/router/lit::renderLitSsrSync':
    '在 `preload()` 加载 SSR 运行时（或 `options.runtime` 提供 `collectResultSync`）后同步渲染 Lit 模板为 DSD HTML。',
  '@openelement/router/lit::renderLitTrustedHtml':
    '把 Lit 模板直接渲染为 `TrustedHtml`，供 OpenElement JSX 的 `innerHTML` 接收点使用。',

  // ── @openelement/router/lit/hydrate ──────────────────────────────────
  '@openelement/router/lit/hydrate::hydrateLitElements':
    '移除 `root` 内 `tagName` 的 SSR 渲染实例上的 `defer-hydration`，返回释放数量。',
  '@openelement/router/lit/hydrate::hydrateLitTags':
    '在一次 DOM 与开放 shadow root 遍历中释放多个 SSR Lit 自定义元素标签以便原地水合。',
  '@openelement/router/lit/hydrate::LitContextController':
    'Lit `ReactiveController` 适配器：从最近的祖先 OpenElement 提供方解析 Community Context Protocol token，并以响应式方式暴露当前值。',
  '@openelement/router/lit/hydrate::LitContextControllerOptions':
    '`LitContextController` 的选项（例如 fallback）。',
  '@openelement/router/lit/hydrate::LitReactiveController':
    'Lit `ReactiveController` 生命周期的结构子集。',
  '@openelement/router/lit/hydrate::LitReactiveHost': 'Lit `ReactiveControllerHost` 的结构子集。',
  '@openelement/router/lit/hydrate::ObservableSignal':
    '上下文值接受的最小 signal 协议（`subscribe`）。',
  '@openelement/router/lit/hydrate::whenLitDefined':
    '等待 `tagName` 在 `customElements` 中注册，然后释放 `root` 内所有带 `defer-hydration` 的实例。',

  // ── @openelement/router/hono ─────────────────────────────────────────
  '@openelement/router/hono::createHonoAdapter':
    '把 WinterCG 处理器包装进 Hono 应用：所有方法与路径都委托给处理器，并转发宿主 env 绑定与执行上下文。',
  '@openelement/router/hono::FetchApplication':
    '暴露 `.fetch` 契约的框架应用（例如 `new Hono()`）。',
  '@openelement/router/hono::toFetchHandler':
    '把框架应用（Hono 应用或任意带 `.fetch` 的对象）转换为显式 HTTP 入口导出的薄 WinterCG 处理器 `(request, env?, platform?) => Promise<Response>`。',
  '@openelement/router/hono::toHonoHandler':
    '把框架无关的 OpenElement 请求处理器适配为 Hono 路由处理器，保留 HEAD 响应体释放规则。',
  '@openelement/router/hono::WinterCgHandler': 'Hono 适配器接受的三参数 Fetch 处理器类型。',

  // ── @openelement/router/client ───────────────────────────────────────
  '@openelement/router/client::CompiledRouteMatcher':
    '客户端路由列表编译出的匹配器表面：匹配、解析与候选计数。',
  '@openelement/router/client::compileRouteMatcher':
    '把客户端路由列表编译为规范的 `URLPatternRouter` 匹配器，不附加路由器实例。',
  '@openelement/router/client::createRouter':
    '为 `options.routes` 按 `options.mode` 创建客户端 SPA 路由器：共享 `URLPatternRouter` 匹配，拥有导航监听与 history/hash 状态，并通过 `onChange` 报告每次提交的导航。',
  '@openelement/router/client::matchRoute': '通过规范的 `URLPatternRouter` 匹配单个路由。',
  '@openelement/router/client::RouteConfig':
    '一条客户端路由：`RouteRecord` 加上 SPA 模式实例化用的自定义元素 `tagName`，以及可选 `guard`（返回 `false` 或重定向路径可否决导航）。',
  '@openelement/router/client::RouteMatch':
    '一次 URL 匹配结果：匹配到的路由记录、其身份、解码后的 `params`、解析后的 `searchParams` 与原始 URLPattern 结果。',
  '@openelement/router/client::RouteOptions':
    '构造选项：所有路由挂载的 URL 前缀，以及尾斜杠是否敏感。',
  '@openelement/router/client::RouteRecord':
    '路由表中存储的一条路由：pathname `path`、可选稳定 `id`、可选非 pathname URL 组件模式与准入的 `methods`。',
  '@openelement/router/client::RouteResolution':
    '路由表对一次请求的裁决：`match`（含解析出的方法）、`method-not-allowed`（含 `allow` 列表）或 `not-found`。',
  '@openelement/router/client::RouterInstance':
    '存活的客户端路由器：导航入口、当前匹配（`currentPath`/`currentRoute`/`params`/`searchParams`）与释放监听器的 `dispose()`。',
  '@openelement/router/client::RouterMode':
    '导航策略：History API（`history`）、URL hash（`hash`）或 file 协议自动检测（`auto`）。',
  '@openelement/router/client::URLPatternRouter':
    '由路由列表构建一次的不可变路由匹配器：冻结每条记录，构造时拒绝重复身份与冲突的 pathname 模式，`resolve()` 返回 `RouteResolution`；是客户端路由器、HTTP 中间件与生成入口共用的唯一路由核心。',

  // ── @openelement/router/http ─────────────────────────────────────────
  '@openelement/router/http::createRouteMiddleware':
    '可挂入任意 WinterCG `fetch(Request)` 宿主中间件链的显式路由中间件；未匹配路径与宿主自有路径继续 `next()`，支持逐方法处理器、405/`Allow`、HEAD/OPTIONS 与按记录级 CSRF 策略（拒绝返回 403 `application/problem+json`）。',
  '@openelement/router/http::CsrfOptions': '页面 action 与 HTTP 路由处理器共享的浏览器来源策略。',
  '@openelement/router/http::HttpHandler':
    '无方言的 WinterCG 路由处理器：返回 `Response` 短路，或调用 `next()` 交给方法处理器链中的下一个处理器。',
  '@openelement/router/http::HttpRouteContext':
    '传给每个 `HttpHandler` 的路由作用域请求上下文；`url` 是包含部署 base 的公开请求 URL，而匹配保持路由相对路径。',
  '@openelement/router/http::HttpRouteMiddlewareOptions':
    '生成路由 HTTP 中间件的选项，包括 CSRF 策略。',
  '@openelement/router/http::HttpRouteRecord':
    'WinterCG 中间件的路由记录：`RouteRecord` 匹配字段加上逐方法处理器（或处理器链）映射。',
  '@openelement/router/http::normalizeRoutePatternForURLPattern':
    '把框架的 Hono 风格路由方言转换为 WHATWG URLPattern 语法。',
  '@openelement/router/http::RouteMatch':
    '一次 URL 匹配结果（路由记录、身份、解码 params、searchParams 与原始 URLPattern 结果）。',
  '@openelement/router/http::RouteOptions': '构造选项：URL 前缀与尾斜杠是否敏感。',
  '@openelement/router/http::RoutePattern':
    'Router 自有的结构性 URLPattern 实例（原生与 polyfill 一致）。',
  '@openelement/router/http::RoutePatternComponentResult':
    '单个 URL 组件匹配组，结构上镜像 Web 标准形状。',
  '@openelement/router/http::RoutePatternComponents':
    '显式 Route Mode 的非 pathname URL 组件（protocol、hostname、port、search、hash 等）；`path` 是唯一 pathname 来源，类型与构造时不接受冲突模式。',
  '@openelement/router/http::RoutePatternResult': 'Router 自有的路由模式 `exec()` 结构结果。',
  '@openelement/router/http::RouteRecord':
    '路由表中存储的一条路由（pathname、稳定 id、非 pathname 组件模式与准入 methods）。',
  '@openelement/router/http::RouteResolution':
    '路由表对一次请求的裁决（`match` / `method-not-allowed` / `not-found`）。',
  '@openelement/router/http::URLPatternConstructor': '原生 `URLPattern` 实现的构造函数形状。',
  '@openelement/router/http::URLPatternRouter':
    '由路由列表构建一次的不可变路由匹配器（共用路由核心，支持注入 `Pattern`）。',

  // ── @openelement/router/middleware ───────────────────────────────────
  '@openelement/router/middleware::composeMiddleware':
    '以可变参数或数组组合中间件，可附带终端处理器。',
  '@openelement/router/middleware::cors':
    'CORS 中间件：显式来源仅在与请求 Origin 匹配时回显；`*` 输出通配但不带凭据（与 `credentials: true` 同用会在构造时抛 `OE_CORS_CREDENTIALS_WILDCARD`）；预检 OPTIONS 短路返回 204/403 并合并 `Vary`。',
  '@openelement/router/middleware::CorsOptions': '`cors` 中间件的选项。',
  '@openelement/router/middleware::csp':
    '从字符串或指令对象设置 Content-Security-Policy，可选 nonce。',
  '@openelement/router/middleware::CspDirectives': 'CSP 指令名到值的映射。',
  '@openelement/router/middleware::CspDirectiveValue': '单个 CSP 指令值：一个来源表达式或其列表。',
  '@openelement/router/middleware::CspOptions': '`csp` 中间件的选项。',
  '@openelement/router/middleware::CspRuntimeOptions':
    '静态策略与逐请求策略共享的运行时 CSP 选项。',
  '@openelement/router/middleware::FetchMiddleware':
    'WinterCG fetch 中间件形状 `(request, next) => Response | Promise<Response>`；按数组顺序洋葱式执行，不调用 `next()` 即短路，重复调用 `next()` 以 `OE_MIDDLEWARE_NEXT_TWICE` 拒绝，异常原样传播，响应头修改不覆盖下游已设置值。',
  '@openelement/router/middleware::logger':
    '使用 `performance.now()` 测量处理器耗时并输出结构化日志（方法、仅 pathname URL、状态与耗时）；`next()` 抛错时记录 500 并原样重抛。',
  '@openelement/router/middleware::LoggerOptions': '`logger` 中间件的选项。',
  '@openelement/router/middleware::requestId':
    '复用合法的入站 id（`[A-Za-z0-9._-]`，不超过 `maxLength`）或生成 `crypto.randomUUID()`，通过请求头传给下游并在响应头设置（除非已设置）。',
  '@openelement/router/middleware::RequestIdOptions': '`requestId` 中间件的选项。',
  '@openelement/router/middleware::RequestLog': '`logger` 中间件输出的一条结构化请求日志记录。',
  '@openelement/router/middleware::securityHeaders':
    '基线安全响应头：不覆盖下游同名响应头；`options.headers` 可覆盖默认值或用 `false` 禁用。',
  '@openelement/router/middleware::SecurityHeadersOptions': '`securityHeaders` 中间件的选项。',
};
