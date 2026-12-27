# Beta 3 草案 · DSD 与样式

## 普通应用

默认使用 Light DOM。组件样式显式导入，Vite 负责 CSS 管线。Tailwind v4 使用官方 `@tailwindcss/vite`。编译器不维护 Tailwind 类名扫描器。组件从静态变为活时保持原有布局和原生表单语义。

## 设计系统

`defineElement` 可显式选择 Shadow Root。`styles` 目标接受经 Vite 解析的资源 URL。若支持构造样式表，需另行定义类型和服务端行为。SSR 在 DSD 内输出 stylesheet 链接，文档资源管理按 URL 去重。动态挂载复用同一资源身份。资源路径应适配 base 和 CDN。

文档级 tokens 和 `@property` 注册的行为需要三引擎验证。preload 仅提供加载提示，首次绘制是否闪烁须在冷缓存和慢网下观察。验证严格 CSP、资源失败和 `/docs/` 子路径部署。多个实例共享资源 URL，记录网络请求与重复内联样式数。

`::part`、CSS 自定义属性和原生 slot 是组件样式与投影的公开契约。明确各组件暴露的部分和变量。

## 表单关联

Shadow Root 内的自定义输入依赖元素升级与 ElementInternals。实现并验证值同步、required、校验、disabled、reset 和状态恢复。无 JS 时只保证原生 Light DOM 控件参与外部表单提交。纯展示 DSD 可以不发送 JS。按钮、对话框和输入控件的交互行为需要分别说明升级前的限制。
