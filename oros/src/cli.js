#!/usr/bin/env node
import { checkBase } from './paths.js';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const [command, ...args] = process.argv.slice(2);
const configs = ['oros.config.js', 'oros.config.mjs'].filter((file) => existsSync(file));
if (configs.length > 1) throw Error('Oros: use only one configuration file.');
const config = resolve(configs[0] ?? 'oros.config.mjs');
const port =
  command === 'dev' && args[0] === '--port' && args.length === 2 ? Number(args[1]) : undefined;
const validArgs =
  !args.length ||
  (Number.isInteger(port) && port > 0 && port <= 65535) ||
  (command === 'content' && args.length === 1 && args[0] === '--check') ||
  command === 'preview';
if (!['init', 'dev', 'preview', 'build', 'manual', 'content'].includes(command) || !validArgs) {
  console.log('Usage: oros init | dev [--port N] | build | preview | manual | content [--check]');
  if (command !== '--help') process.exitCode = 1;
} else if (command === 'init') {
  if (existsSync(config) || existsSync('docs'))
    throw Error('Oros: keep existing docs and configuration. Run oros build instead.');
  await mkdir('docs/zh', { recursive: true });
  const { starter } = await import('./starter.js');
  for (const [file, content] of Object.entries(starter())) {
    try {
      await writeFile(file, content, { flag: 'wx' });
    } catch (error) {
      // Never replace an existing theme.css: the site may already own one.
      if (file !== 'theme.css' || error?.code !== 'EEXIST') throw error;
    }
  }
  console.log('Created docs, oros.config.mjs and theme.css. Run npx oros dev.');
} else {
  const options = existsSync(config) ? { ...(await import(pathToFileURL(config))).default } : {};
  if (port) options.server = { ...options.server, port, strictPort: true };
  if (command === 'preview' && !options.application && args.length)
    throw Error('Unexpected preview arguments');
  const { metadata, defaultInput, globParent } = await import('./content/core.js');
  const { input = defaultInput, output = 'dist', base = '/' } = options;
  checkBase(base);
  if (options.application && command !== 'manual') {
    const { runApplication } = await import('./application/index.js');
    await runApplication(command, args, options);
  } else if (command === 'content') {
    throw Error('oros content needs an application configuration');
  } else if (command === 'manual') {
    const { writeManual } = await import('./manual.js');
    const manifest = JSON.parse(await readFile('package.json', 'utf8'));
    const index = await writeManual(await metadata(input, options), manifest, output);
    console.log(join(output, 'agent-docs.json'), index.tasks.length, 'sections');
  } else if (command === 'build') {
    const { buildSite } = await import('./generator.js');
    for (const page of await buildSite({
      ...options,
      output: process.env.OROS_DEV_OUTPUT || output,
    }))
      console.log(page.href);
  } else {
    const { createServer, preview } = await import('vite');
    const shared = {
      server: options.server,
      configFile: false,
      appType: 'mpa',
      publicDir: false,
      envDir: false,
    };
    if (command === 'preview') {
      if (!existsSync(join(output, 'articles.json')))
        throw Error('Oros: run oros build before preview.');
      (await preview({ ...shared, base, build: { outDir: resolve(output) } })).printUrls();
    } else {
      const { watchContent } = await import('./vite.js');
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
      const paths = input.map(globParent);
      if (options.theme) paths.push(options.theme);
      if (options.assets) paths.push(options.assets);
      const server = await createServer({
        ...shared,
        root,
        server: { ...options.server, watch: { ignored: [root] }, fs: { allow: [root] } },
        plugins: [watchContent(paths, build)],
      });
      try {
        await build();
      } catch (error) {
        console.error(error.message);
        await mkdir(target, { recursive: true });
        try {
          await writeFile(
            home,
            '<!doctype html><title>Oros</title><p>Build failed. Check the terminal and save your changes to retry.</p>',
            { flag: 'wx' },
          );
          placeholder = true;
        } catch (writeError) {
          if (writeError.code !== 'EEXIST') throw writeError;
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
