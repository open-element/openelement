---
title: '组件'
---

## 声明组件

Element 提供信号和原生自定义元素的 Vite 编译器。默认使用 Light DOM。下面的例子运行在启用了 Element 插件的独立 Vite 应用中。

```tsx
import { defineElement, signal } from '@openelement/element';

function Counter() {
  const count = signal(0);
  return <button onClick={() => count.value++}>{count.value}</button>;
}

export default defineElement(Counter, { tag: 'my-counter' });
```

在浏览器入口导入模块以注册标签，再在文档中使用 `<my-counter></my-counter>`。通过 `shadow: true` 启用开放的 Shadow Root。

## Vite

```ts
import { element } from '@openelement/element/vite';
import { defineConfig } from 'vite';

export default defineConfig({ plugins: [element()] });
```

Shadow Root 使用原生 slot 投影内容。模块加载时注册组件。
