---
title: '教程'
---

## 渲染页面

创建 `app/routes/hello.tsx`。

```tsx
export const head = { title: 'Hello' };

export default function Hello() {
  return <main><h1>Hello, OpenElement</h1></main>;
}
```

## 加载数据

```tsx
import type { PageProps } from '@openelement/router';

export const loader = async () => ({ message: 'Hello' });

export default function Hello({ data }: PageProps<typeof loader>) {
  return <main><h1>{data.message}</h1></main>;
}
```

Router 从 loader 推导数据类型。静态路由在构建时执行 loader。
