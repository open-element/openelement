# Beta 3 原型

这些实验为 [Beta 3 计划](../../../docs/architecture/beta3-step-by-step-plan.md)提供早期证据。脚本不发布包，不修改框架源码。输出保存在系统临时目录。运行前安装仓库依赖并准备 Playwright 三引擎。

## 复现

从仓库根目录运行以下命令。

```sh
node tools/prototypes/beta3/compiler.mjs
node tools/prototypes/beta3/api-types.mjs
node tools/prototypes/beta3/browser.mjs
node tools/prototypes/beta3/pack.mjs
```

最后一条命令打印 tarball 目录。将该目录传给消费者脚本。

```sh
node tools/prototypes/beta3/verify-pack.mjs /path/to/oe-beta3-pack --node22
```

消费者脚本会从 npm 安装依赖。`--node22` 还会通过 npm 获取精确的 Node 22.12.0，运行 HTTP 和 Vite 构建。临时目录保留供检查。

## 观察结果

| 实验 | 结果与范围 |
| --- | --- |
| 组件边界 | TypeScript AST 原型识别信号别名、简单默认重导出、静态父级中的活组件、显式岛声明和直接传入的函数。未知导入调用拒绝分类。运行时值检查覆盖循环和不支持的值。 |
| API 类型 | 直接读取公开 API 草案并编译 ActionData 类型，覆盖单动作、具名动作、失败、重定向及联合返回值。 |
| 发布闭包 | 从当前源码构建 Element、Router、Create、Compiler、Protocol，再将后两者放入 Element 的临时包。独立安装三份 tarball 后，类型检查、CLI 帮助、HTTP 请求、Vite 编译和静态应用构建通过。浏览器构建检查未发现 TypeScript 编译器模块。 |
| Node 22 | 首轮 HTTP 请求因缺少全局 URLPattern 失败。完整构建还遇到 CLI 的 Node 24.2 下限、import.meta.main 和 findPackageJSON 的版本差异。暂存包增加 URLPattern 初始化、CLI 入口判断和基于解析库的 package.json 回退后，Node 22.12.0 的 HTTP、Vite 和静态应用构建通过。 |
| DSD 与表单 | Chromium、Firefox、WebKit 均显示 50 个按钮的共享 CSS，无内联 style。文档级注册使 Shadow Root 内的非继承属性获得初始值。动态按钮样式和焦点委托通过。升级后的输入值、required、reset、disabled 检查通过。严格 CSP 下未观察到违规。无 JS 时仅原生输入出现在 FormData 中。 |
| 水合 | 三引擎的简化 claim 实验覆盖正常节点身份、插入节点后的部分订阅清理、重新挂载、输入与选区保留、关闭的 Shadow Root 引用。 |
| 慢样式 | 延迟 CSS 后 Firefox 和 WebKit 在采样时得到未着色按钮的背景色。Chromium 在本次采样窗口内未观察到按钮 DOM。计算样式不等于实际屏幕绘制，仍需真实网络和绘制测量。 |

## 尚待验证

- 编译原型以文件为单位处理有限语法。多导出、完整模块解析、循环导入、属性数据流与真实代码生成仍需实现和验证。
- 水合实验使用独立 DOM 代码。生产编译器的标记、嵌套组件销毁、事件回放和故障恢复仍需集成验证。
- 样式实验在构建后提取注册规则。正式实现需将资源生成纳入 Vite 的内容哈希与 manifest 流程，并验证真实部署的缓存、CSP 和首次绘制。
- 打包实验保留了现有导出并增加内部导出，尚未收口到目标入口数量。旧 Hono、Lit、PostCSS 等实现仍在候选中。生产交付还需审查依赖体积、类型闭包、生成代码路径与内部导出范围。
- URLPattern 暂存方案会安装全局 polyfill，浏览器路由可能承担额外代码。需测量并评估是否可在构造器边界注入。含动态路由、表单及部署适配的应用仍待验证。
- Node 22 的 package.json 回退需要验证工作区链接、包自引用、条件导出和嵌套 package.json 与原生解析的等价性。CLI 的独立子命令入口仍需逐项检查。
- Oros 内容切片及完整迁移尚未执行。现有发布与托管验收门禁继续有效。
