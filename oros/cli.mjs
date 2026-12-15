#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const [command, ...args] = process.argv.slice(2);
const config = resolve('oros.config.mjs');
if (args.length || !['init', 'dev', 'preview', 'build', 'manual'].includes(command)) {
  console.log('Usage: oros init | dev | build | preview | manual');
  if (command !== '--help') process.exitCode = 1;
} else if (command === 'init') {
  if (existsSync(config) || existsSync('docs'))
    throw Error('Oros: keep existing docs and oros.config.mjs. Run oros build instead.');
  await mkdir('docs/zh', { recursive: true });
  const example = '\n\n```js\nexport const count = value => value + 1;\n```\n';
  for (const [dir, lang, title, guide, api] of [
    ['', 'en', 'Counter', 'Try the [API](./api.md).', 'Add one to a number.'],
    ['zh/', 'zh', '计数器', '试试 [API](./api.md)。', '给一个数字加一。'],
  ]) {
    const page = (key, body) =>
      writeFile(
        'docs/' + dir + key + '.md',
        `---\nlang: ${lang}\ntranslationKey: ${key}\norder: ${key === 'index' ? 1 : 2}\n---\n\n${body}`,
        { flag: 'wx' },
      );
    await page('index', '# ' + title + '\n\n' + guide + '\n');
    await page('api', '# API\n\n## count\n\n' + api + example);
  }
  await writeFile(config, "export default {title:'Counter', base:'/', search:true};\n", {
    flag: 'wx',
  });
  console.log('Created docs and oros.config.mjs. Run oros dev.');
} else {
  const options = existsSync(config) ? (await import(pathToFileURL(config))).default : {};
  const { input = ['docs/**/*.md'], output = 'dist', base = '/' } = options;
  if (!/^\/(?:[\w-]+\/)*$/.test(base)) throw Error('Oros: expected a root-relative base directory');
  if (command === 'manual') {
    const { metadata } = await import('./core.mjs');
    const { writeManual } = await import('./manual.mjs');
    const manifest = JSON.parse(await readFile('package.json', 'utf8'));
    const index = await writeManual(await metadata(input), manifest, output);
    console.log(join(output, 'agent-docs.json'), index.tasks.length, 'sections');
  } else if (command === 'build') {
    const { buildSite } = await import('./generator.mjs');
    for (const page of await buildSite({
      ...options,
      output: process.env.OROS_DEV_OUTPUT || output,
    }))
      console.log(page.href);
  } else {
    const { createServer, preview } = await import('vite');
    const shared = { configFile: false, appType: 'mpa', publicDir: false, envDir: false };
    if (command === 'preview') {
      if (!existsSync(join(output, 'articles.json')))
        throw Error('Oros: run oros build before preview.');
      (await preview({ ...shared, base, build: { outDir: resolve(output) } })).printUrls();
    } else {
      const { watchContent } = await import('./vite.mjs');
      const root = await realpath(await mkdtemp(join(tmpdir(), 'oros-dev-')));
      const target = join(root, base);
      const home = join(target, 'index.html');
      let placeholder = false;
      const build = async () => {
        if (placeholder) {
          await rm(home, { force: true });
          placeholder = false;
        }
        await promisify(execFile)(process.execPath, [import.meta.filename, 'build'], {
          env: { ...process.env, OROS_DEV_OUTPUT: target },
        });
      };
      const { default: globParent } = await import('glob-parent');
      const paths = input.map((pattern) => globParent(pattern));
      if (options.assets) paths.push(options.assets);
      const server = await createServer({
        ...shared,
        root,
        server: { watch: { ignored: [root] }, fs: { allow: [root] } },
        plugins: [watchContent(paths, build)],
      });
      try {
        await build();
      } catch (error) {
        console.error(error.message);
        await mkdir(target, { recursive: true });
        if (!existsSync(home)) {
          await writeFile(
            home,
            '<!doctype html><title>Oros</title><p>Build failed. Check the terminal and save your changes to retry.</p>',
            { flag: 'wx' },
          );
          placeholder = true;
        }
      }
      const close = async () => {
        await server.close();
        await rm(root, { recursive: true, force: true });
      };
      process.once('SIGINT', close);
      process.once('SIGTERM', close);
      await server.listen();
      console.log('Oros dev', new URL(base, server.resolvedUrls.local[0]).href);
    }
  }
}
