import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  compileComponent,
  compileServerModule,
  type CompileComponentOptions,
  type CompileServerModuleOptions,
} from '../../src/index.ts';

const compilerRoot = fileURLToPath(new URL('../../', import.meta.url));
const fixturesDir = fileURLToPath(new URL('../fixtures/', import.meta.url));
const createTemplatesDir = fileURLToPath(
  new URL('../../../create/templates/app/', import.meta.url),
);

let importSequence = 0;

/** Remove side-effect CSS imports so compiled SSR modules can run directly in Node. */
export function stripCssImports(code: string): string {
  const lines = code.split('\n');
  const kept: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (
      (trimmed.startsWith('import "') || trimmed.startsWith("import '")) &&
      trimmed.includes('.css') &&
      trimmed.endsWith(';')
    ) {
      continue;
    }
    kept.push(line);
  }
  return `${kept.join('\n')}\n`;
}

/** Write in-memory ES modules to a temp directory under the package and import one entry. */
export async function importCompiledModules(
  files: Readonly<Record<string, string>>,
  entry: string,
): Promise<Record<string, unknown>> {
  const dir = await mkdtemp(path.join(compilerRoot, '.tmp-ssr-'));
  try {
    for (const [relative, content] of Object.entries(files)) {
      const target = path.join(dir, relative);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, content, 'utf8');
    }
    const url = `${pathToFileURL(path.join(dir, entry)).href}?v=${++importSequence}`;
    const loaded = (await import(url)) as Record<string, unknown>;
    return { ...loaded };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function resolveCompilerStyleUrl(specifier: string, importer: string): string {
  if (specifier.startsWith('.') || specifier.startsWith('/')) {
    const resolved = specifier.startsWith('/')
      ? path.join(compilerRoot, specifier)
      : path.resolve(path.dirname(importer), specifier);
    const relative = path.relative(compilerRoot, resolved).replace(/\\/g, '/');
    if (!relative.startsWith('..')) return `/${relative}`;
  }
  return specifier;
}

/** Compile and execute one component's SSR producer module. */
export async function renderComponentSsr(
  source: string,
  filePath: string,
  options: Omit<CompileComponentOptions, 'filePath'>,
  props: Record<string, unknown> = {},
  opts: Record<string, unknown> = {},
): Promise<string> {
  const compiled = compileComponent(source, { ...options, filePath });
  if (compiled.liveness === 'static') {
    const module = await importCompiledModules(
      { 'component.ssr.mjs': stripCssImports(compiled.ssrCode) },
      'component.ssr.mjs',
    );
    const fn = module.default as (input: Record<string, unknown>) => unknown;
    return String(fn(props));
  }
  const module = await importCompiledModules(
    { 'component.ssr.mjs': stripCssImports(compiled.ssrCode) },
    'component.ssr.mjs',
  );
  const exportName = `${compiled.componentName}__ssr`;
  const fn = module[exportName] as
    | ((input: Record<string, unknown>, options: Record<string, unknown>) => unknown)
    | undefined;
  if (!fn) throw new Error(`missing SSR export ${exportName}`);
  return String(fn(props, opts));
}

/** Compile and execute one server module and call its default export. */
export async function renderServerDefault(
  source: string,
  filePath: string,
  options: Omit<CompileServerModuleOptions, 'filePath'> = {},
  props: Record<string, unknown> = {},
): Promise<string> {
  const result = compileServerModule(source, { ...options, filePath });
  const module = await importCompiledModules(
    { 'module.ssr.mjs': stripCssImports(result.code) },
    'module.ssr.mjs',
  );
  const fn = module.default as ((input?: Record<string, unknown>) => unknown) | undefined;
  if (!fn) throw new Error('missing default export');
  return String(fn(props));
}

/** Compile and render SSR HTML for the browser-test fixtures. */
export async function renderVirtualSsrFixtures(): Promise<Record<string, string>> {
  const myCounterSource = await readFile(
    path.join(createTemplatesDir, 'components/my-counter.tsx.tmpl'),
    'utf8',
  );
  const liveTimerSource = await readFile(
    path.join(createTemplatesDir, 'components/live-timer.tsx.tmpl'),
    'utf8',
  );
  const siteShellSource = await readFile(
    path.join(createTemplatesDir, 'components/site-shell.tsx.tmpl'),
    'utf8',
  );
  const homeRouteSource = await readFile(
    path.join(createTemplatesDir, 'routes/index.tsx.tmpl'),
    'utf8',
  );

  const myCounter = compileComponent(myCounterSource, {
    filePath: 'app/components/my-counter.tsx',
  });
  const liveTimer = compileComponent(liveTimerSource, {
    filePath: 'app/components/live-timer.tsx',
  });
  const siteShell = compileComponent(siteShellSource, {
    filePath: 'app/components/site-shell.tsx',
  });
  const route = compileServerModule(homeRouteSource, {
    filePath: 'app/routes/index.tsx',
    resolveImport(specifier) {
      if (specifier === '../components/my-counter') {
        return {
          kind: 'live',
          tag: 'my-counter',
          moduleId: './my-counter.ssr.mjs',
          ssrExport: 'MyCounter__ssr',
        };
      }
      if (specifier === '../components/live-timer') {
        return {
          kind: 'live',
          tag: 'live-timer',
          moduleId: './live-timer.ssr.mjs',
          ssrExport: 'LiveTimer__ssr',
        };
      }
      if (specifier === '../components/site-shell') {
        return {
          kind: 'static',
          moduleId: './site-shell.ssr.mjs',
          ssrExport: 'SiteShell',
        };
      }
      return null;
    },
  });
  const starterModule = await importCompiledModules(
    {
      'my-counter.ssr.mjs': stripCssImports(myCounter.ssrCode),
      'live-timer.ssr.mjs': stripCssImports(liveTimer.ssrCode),
      'site-shell.ssr.mjs': stripCssImports(siteShell.ssrCode),
      'index.ssr.mjs': stripCssImports(route.code),
    },
    'index.ssr.mjs',
  );
  const starterFn = starterModule.default as () => unknown;
  const starterHtml = String(starterFn());

  const shadowSource = await readFile(path.join(fixturesDir, 'shadow-counter.tsx'), 'utf8');
  const shadowHtml = await renderComponentSsr(
    shadowSource,
    path.join(fixturesDir, 'shadow-counter.tsx'),
    { resolveStyleUrl: resolveCompilerStyleUrl },
    {},
    { activate: 'load' },
  );

  const labSource = await readFile(path.join(fixturesDir, 'control-lab.tsx'), 'utf8');
  const labHtml = await renderComponentSsr(
    labSource,
    path.join(fixturesDir, 'control-lab.tsx'),
    {},
    {},
    { activate: 'load' },
  );

  const nestedSource = await readFile(path.join(fixturesDir, 'nested-control.tsx'), 'utf8');
  const nestedHtml = await renderComponentSsr(
    nestedSource,
    path.join(fixturesDir, 'nested-control.tsx'),
    {},
    {},
    { activate: 'load' },
  );

  const providerSource = await readFile(path.join(fixturesDir, 'context-provider.tsx'), 'utf8');
  const consumerSource = await readFile(path.join(fixturesDir, 'context-consumer.tsx'), 'utf8');
  const pageSource = await readFile(path.join(fixturesDir, 'context-page.tsx'), 'utf8');
  const tokenSource = await readFile(path.join(fixturesDir, 'context-token.js'), 'utf8');
  const provider = compileComponent(providerSource, {
    filePath: path.join(fixturesDir, 'context-provider.tsx'),
  });
  const consumer = compileComponent(consumerSource, {
    filePath: path.join(fixturesDir, 'context-consumer.tsx'),
  });
  const page = compileServerModule(pageSource, {
    filePath: path.join(fixturesDir, 'context-page.tsx'),
    resolveImport(specifier) {
      if (specifier === './context-provider') {
        return {
          kind: 'live',
          tag: 'context-provider',
          moduleId: './context-provider.ssr.mjs',
          ssrExport: 'ThemeProvider__ssr',
        };
      }
      if (specifier === './context-consumer') {
        return {
          kind: 'live',
          tag: 'context-consumer',
          moduleId: './context-consumer.ssr.mjs',
          ssrExport: 'ThemeConsumer__ssr',
        };
      }
      return null;
    },
  });
  const contextModule = await importCompiledModules(
    {
      'context-token.js': tokenSource,
      'context-provider.ssr.mjs': stripCssImports(provider.ssrCode),
      'context-consumer.ssr.mjs': stripCssImports(consumer.ssrCode),
      'context-page.ssr.mjs': stripCssImports(page.code),
    },
    'context-page.ssr.mjs',
  );
  const contextFn = contextModule.default as () => unknown;
  const contextHtml = String(contextFn());

  return { starterHtml, shadowHtml, labHtml, nestedHtml, contextHtml };
}

let cachedFixtures: Promise<Record<string, string>> | null = null;

/** Cached variant used by the virtual SSR fixture plugin. */
export function renderVirtualSsrFixturesCached(): Promise<Record<string, string>> {
  cachedFixtures ??= renderVirtualSsrFixtures();
  return cachedFixtures;
}
