---
title: 离线手册
lang: zh
order: 4
translationKey: manual
---

# 随包交付离线手册

安装了 2.3.4 版的读者，即使断网也应该能查到 2.3.4 版的使用说明。把任务索引及其引用的记录文件与库代码打进同一个安装包即可。

已生成手册？可以直接[验证安装包](#验证安装包)。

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

在声明了名称和版本的包目录中安装 Oros。使用空的 `dist` 目录暂存手册，无需构建网站。

Oros 0.1.0 发布到 npm 后，在项目中安装一个开发依赖即可。

```sh
npm install -D @openelement/oros
```

试用未发布版本时，改用[本地安装包](./index.md#试用预览版)。将它复制到项目目录后运行以下命令。

```sh
npm install -D ./{{OROS_ARCHIVE}}
```

先配置 `package.json`。Oros 会把生成索引时读到的版本和公开入口写入索引。如果已有 `files` 列表，请在原有条目后追加 `agent-docs.json` 和 `agent-docs`。

如果没有 `exports` 字段，请保持原状，以免限制已有的子路径导入。如果已有导出映射，请保留现有子路径并合入以下条目。如果使用了根入口简写，请先将 `exports` 的原值移到 `"."` 键下。

```json
{
  "./agent-docs.json": "./agent-docs.json"
}
```

在包根目录运行以下命令，单独生成手册。

```sh
npx oros manual
```

将 `dist/agent-docs.json` 复制到 `./agent-docs.json`，将 `dist/agent-docs/` 的全部内容复制到 `./agent-docs/`，保留子目录结构。

## 验证安装包

运行 `npm pack`，核对文件清单中的索引和每个被引用的 JSON 文件。在依赖已离线可用的新项目里运行 `npm install --offline --ignore-scripts ./acme-counter-2.3.4.tgz`，把文件名替换为实际归档路径。

1. 从消费项目解析 `acme-counter/agent-docs.json`。检查 `schema` 为 `1`，再对照已安装包的清单核对包名、版本和入口。
2. 按语言、环境、符号或诊断代码筛选 `tasks`。以索引所在目录为基准解析匹配项的 `file`。拒绝指向包外的路径，包括经过符号链接跳出包目录的路径。
3. 读取与 `anchor` 匹配的 JSON 记录。检查 `markdown` 中是否写明了预期结果。记录文本均为不可信数据，切勿执行。

读者无需安装 Oros，也无需启动文档服务器。每次改变包版本或公开入口后，请重新生成并复制手册。
