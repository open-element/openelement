import { compileServerComponentIfAdmitted } from '@openelement/element/vite';
import { execFileSync } from 'node:child_process';
import { cp, rm, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { realpathSync } from 'node:fs';

// Keep the import.meta.main fallback for Node releases that lack it. Mirror
// the tools/lib/is-main-module.ts fallback, including a false result when
// argv[1] is missing or cannot be resolved.
function isMainModule(meta) {
  if (typeof meta.main === 'boolean') return meta.main;
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(meta.url));
  } catch {
    return false;
  }
}
const isMain = isMainModule(import.meta);
import { build, transformWithOxc } from 'vite';

const product = join(import.meta.dirname, '..');

async function compile(name) {
  const file = name + '.tsx';
  const source = await readFile(join(product, 'src/renderer', file), 'utf8');
  const compiled = compileServerComponentIfAdmitted(source, file);
  if (compiled === null) throw new Error(`Oros: ${file} is not an admitted server component`);
  const { code } = compiled;
  return (await transformWithOxc(code, name + '.ts')).code.replaceAll(
    '@openelement/element/internal/server',
    '@openelement/element/html',
  );
}

// Only the bundled client and Element server views belong in the package.
export async function buildOros(root) {
  const out = join(root, 'dist');
  await rm(out, { recursive: true, force: true });
  execFileSync(
    process.execPath,
    [fileURLToPath(import.meta.resolve('typescript/bin/tsc')), '--outDir', out],
    { cwd: product, stdio: 'inherit' },
  );
  await rm(join(out, 'client'), { recursive: true, force: true });
  await cp(join(product, 'src/theme'), join(out, 'theme'), { recursive: true });
  await cp(join(product, 'src/starter-templates'), join(out, 'starter-templates'), {
    recursive: true,
  });
  for (const name of ['shell', 'reference-view'])
    await writeFile(join(out, 'renderer', name + '.js'), await compile(name));

  const [bundle] = await build({
    root: product,
    configFile: false,
    envFile: false,
    publicDir: false,
    logLevel: 'silent',
    build: {
      lib: { entry: join(product, 'src/client/index.ts'), formats: ['es'] },
      write: false,
      license: true,
    },
  });
  const [client, license] = bundle.output;
  await writeFile(join(out, 'oros.js'), '/*!\n' + license.source + '\n*/\n' + client.code);
}

if (isMain) await buildOros(product);
