// Both archives include this module. Neither CLI needs the other installed.
export function starter(name = 'Counter') {
  const files = {
    'oros.config.mjs': `export default { title: '${name}', base: '/', search: true };\n`,
  };
  for (const lang of ['en', 'zh']) {
    const zh = lang === 'zh';
    const dir = zh ? 'docs/zh' : 'docs';
    const page = (key, order, body) => {
      files[`${dir}/${key}.md`] =
        `---\nlang: ${lang}\ntranslationKey: ${key}\norder: ${order}\n---\n\n${body}\n`;
    };
    page(
      'index',
      1,
      zh
        ? `# 欢迎使用 ${name}\n\n编辑 \`docs/zh/index.md\` 后保存。试试 [API](./api.md)，或[预览站点](./guide.md)。`
        : `# Welcome to ${name}\n\nEdit \`docs/index.md\` and save. Try the [API](./api.md) or [preview the site](./guide.md).`,
    );
    page(
      'guide',
      2,
      zh
        ? '# 预览站点\n\n运行 `npx oros build` 和 `npx oros preview`，打开终端中的网址。\n\n## 离线手册\n\n运行 `npx oros manual` 生成 `dist/agent-docs.json`。[返回首页](./index.md)'
        : '# Preview the site\n\nRun `npx oros build` and `npx oros preview`. Open the printed URL.\n\n## Offline manual\n\nRun `npx oros manual` to create `dist/agent-docs.json`. [Back home](./index.md)',
    );
    page(
      'api',
      3,
      '# API\n\n## count\n\n' +
        (zh ? '给一个数字加一。' : 'Add one to a number.') +
        '\n\n```js\nexport const count = value => value + 1;\n```',
    );
  }
  return files;
}
