---
title: '表单'
---

## 原生提交

页面导出 action 并提交原生表单。Form 组件为支持的浏览器导航提供增强标记。JavaScript 加载前仍可原生提交。

```tsx
import { Form, fail } from '@openelement/router';

export async function action({ formData }: { formData: FormData }) {
  const name = String(formData.get('name') ?? '');
  if (!name) return fail(422, { error: 'Name is required' });
  return { saved: true };
}

export default function Page() {
  return <Form><input name="name" required /><button>Save</button></Form>;
}
```

具名 action 使用 `?/name`。即使 GET 已预渲染，POST 仍需要服务端。
