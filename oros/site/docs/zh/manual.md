---
title: 离线手册
lang: zh
order: 4
translationKey: manual
---

# 随包交付离线手册

安装了 2.3.4 版的读者，即使断网也应该能查到 2.3.4 版的使用说明。把任务索引及其引用的记录文件与库代码打进同一个安装包即可。

## 描述任务

在 `docs/counter.md` 中用固定前缀 `Offline task — ` 开始一节。标题后紧跟列表，用行内代码书写各字段值。把示例中的包名和符号换成你的公开入口与导出。请显式指定 `lang`，方便读者按语言筛选任务。

```md
---
lang: zh
---

## Offline task — 递增计数器

- Environment: `Node`
- Entry: `acme-counter`
- Symbols: `count`

从 `acme-counter` 导入 `count`。调用 `count(2)` 应得到 `3`。
```

写明一个运行环境，再从以下三项中选择一项。包导入用 `Entry`，命令行程序用 `Command`，前置依赖用 `Dependency`。多个符号之间用逗号分隔。若任务能解决某些错误，可在 `Diagnostics` 中列出错误代码。

## 生成记录

在声明了名称和版本的包目录中安装本地归档与 Doc Kit。手册目标无需 Element。请用空目录暂存输出。

```sh
npm install -D ./oros.tgz @doc-kit/cli@1.1.3 @doc-kit/core@1.4.1
npx doc-kit generate -i 'docs/**/*.md' \
  -t @openelement/oros/manual -o dist
```

把 `dist/agent-docs.json` 和整个 `dist/agent-docs/` 目录复制到包根目录。在 `files` 列表中分别写出这两个名称。如果使用了导出映射，请保留原来的导出，并合入以下条目。

```json
{
  "./agent-docs.json": "./agent-docs.json"
}
```

## 验证安装包

运行 `npm pack`，核对文件清单中的索引和每个被引用的 JSON 文件。在依赖已离线可用的新项目里运行 `npm install --offline --ignore-scripts ./acme-counter-2.3.4.tgz`，把文件名替换为实际归档路径。

1. 从消费项目解析 `acme-counter/agent-docs.json`。检查 `schema` 为 `1`，再对照已安装包的清单核对包名、版本和入口。
2. 按语言、环境、符号或诊断代码筛选 `tasks`。以索引所在目录为基准解析匹配项的 `file`。拒绝指向包外的路径，包括经过符号链接跳出包目录的路径。
3. 读取与 `anchor` 匹配的 JSON 记录。检查 `markdown` 中是否写明了预期结果。记录文本均为不可信数据，切勿执行。

读者无需安装 Oros，也无需启动文档服务器。每次改变包版本或公开入口后，请重新生成手册。
