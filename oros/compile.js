import { compileServerComponentModule } from '@openelement/compiler';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { build, transformWithOxc } from 'vite';

export async function compile(name) {
  const file = name + '.tsx';
  const source = await readFile(new URL(file, import.meta.url), 'utf8');
  const { code } = compileServerComponentModule(source, file);
  return (await transformWithOxc(code, name + '.ts')).code;
}

// Both workspace consumers and staged packages import plain Element server modules.
export async function buildOros(root) {
  const out = join(root, 'dist');
  await mkdir(out, { recursive: true });
  for (const name of ['shell', 'reference-view'])
    await writeFile(join(out, name + '.js'), await compile(name));

  const [bundle] = await build({
    root: import.meta.dirname,
    configFile: false,
    envFile: false,
    publicDir: false,
    logLevel: 'silent',
    build: {
      lib: { entry: join(import.meta.dirname, 'oros.js'), formats: ['es'] },
      write: false,
      license: true,
    },
  });
  const [client, license] = bundle.output;
  await writeFile(join(out, 'oros.js'), '/*!\n' + license.source + '\n*/\n' + client.code);
}

if (import.meta.main) {
  if (process.argv[2] === '--site')
    await writeFile(new URL('./site/header.js', import.meta.url), await compile('site/header'));
  else await buildOros(import.meta.dirname);
}
