import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { Plugin } from 'vite';
import type { OpenElementTailwindOptions } from '../types.ts';

type TailwindViteFactory = () => Plugin[];

let tailwindVite: TailwindViteFactory | null = null;
try {
  const loaded: unknown = await import('@tailwindcss/vite');
  const candidate =
    loaded && typeof loaded === 'object' && 'default' in loaded
      ? (loaded as { default?: unknown }).default
      : loaded;
  if (typeof candidate === 'function') tailwindVite = candidate as TailwindViteFactory;
} catch {
  // @tailwindcss/vite is an optional peer; missing until tailwind is enabled.
}

/** Project-relative path of the generated Tailwind entry stylesheet. */
export const TAILWIND_ENTRY_PATH: string = '.openElement/tailwind.css';

/** Absolute path of the generated Tailwind entry for `root`. */
export function tailwindEntryFile(root: string): string {
  return path.join(root, TAILWIND_ENTRY_PATH);
}

function normalizeThemeSources(option: boolean | OpenElementTailwindOptions): readonly string[] {
  if (typeof option !== 'object') return [];
  return option.theme ?? [];
}

function isPackageSource(source: string): boolean {
  return source.startsWith('@') || source.startsWith('#') || source.startsWith('tailwindcss');
}

function sourceImportSpecifier(root: string, source: string): string {
  if (isPackageSource(source)) return source;
  const absolute = path.isAbsolute(source) ? source : path.resolve(root, source);
  return relativeFromEntry(root, absolute);
}

function realRootPath(root: string): string {
  try {
    return realpathSync(root);
  } catch {
    return root;
  }
}

function relativeFromEntry(root: string, absolute: string): string {
  const relative = path
    .relative(path.join(realRootPath(root), '.openElement'), absolute)
    .replaceAll('\\', '/');
  return relative.startsWith('.') ? relative : `./${relative}`;
}

function tailwindCssSource(root: string): string {
  try {
    const require = createRequire(import.meta.url);
    const viteEntry = require.resolve('@tailwindcss/vite');
    const pkgJson = createRequire(viteEntry).resolve('tailwindcss/package.json');
    return relativeFromEntry(root, path.join(path.dirname(pkgJson), 'index.css'));
  } catch {
    return 'tailwindcss';
  }
}

/** Build the CSS text for the generated Tailwind entry. */
export function buildTailwindEntryCss(
  root: string,
  option: boolean | OpenElementTailwindOptions,
): string {
  const lines: string[] = [`@import "${tailwindCssSource(root)}";`];
  for (const source of normalizeThemeSources(option)) {
    lines.push(`@import "${sourceImportSpecifier(root, source)}";`);
  }
  return `${lines.join('\n')}\n`;
}

function ensureTailwindEntry(root: string, option: boolean | OpenElementTailwindOptions): string {
  const file = tailwindEntryFile(root);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, buildTailwindEntryCss(root, option), 'utf8');
  return file;
}

/**
 * Tailwind v4 integration: loads the official `@tailwindcss/vite` plugin and
 * keeps a generated virtual theme entry under `<root>/.openElement/tailwind.css`.
 */
export function tailwindPlugins(option: boolean | OpenElementTailwindOptions): Plugin[] {
  if (!tailwindVite) {
    throw new Error(
      '[openElement] Tailwind integration requires the optional peer dependency @tailwindcss/vite.',
    );
  }
  const entry: Plugin = {
    name: 'openelement:tailwind-entry',
    configResolved(config): void {
      ensureTailwindEntry(config.root, option);
    },
  };
  return [...tailwindVite(), entry];
}
