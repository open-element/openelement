import { mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { OpenElementError } from '@openelement/protocol/errors';
import type { ComponentManifest, CustomElementsManifest } from '@openelement/protocol/manifest';
import { compileComponent, extractCem } from './compile.ts';
export interface ComponentPackageBuildOptions {
  readonly root: string;
  readonly outDir?: string;
  readonly entries?: readonly string[];
  readonly name?: string;
  readonly version?: string;
  readonly styles?: readonly string[];
}
export interface BuiltComponentPackage {
  readonly manifest: ComponentManifest;
  readonly componentManifest: ComponentManifest;
  readonly cem: CustomElementsManifest;
  readonly files: readonly string[];
}
interface PackageJsonData {
  readonly name?: string;
  readonly version?: string;
  readonly exports?: unknown;
  readonly main?: string;
}
const jsonText = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
const normalizePath = (value: string): string => value.replace(/\\/g, '/');
const isComponentSource = (file: string): boolean => file.endsWith('.tsx') || file.endsWith('.jsx');
const hasSafeRelativePath = (entry: string): boolean => {
  if (entry.length === 0 || entry.includes('\0') || entry.includes('\\')) return false;
  if (path.isAbsolute(entry) || /^[a-zA-Z]:/.test(entry)) return false;
  return !entry.split('/').some((segment) => segment === '..' || segment === '');
};

function isWithinRoot(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

async function resolveContained(root: string, target: string): Promise<string | null> {
  let realRoot: string;
  let realTarget: string;
  try {
    [realRoot, realTarget] = await Promise.all([realpath(root), realpath(target)]);
  } catch {
    return null;
  }
  return isWithinRoot(realRoot, realTarget) ? realTarget : null;
}
function collectExportTargets(value: unknown, out: string[]): void {
  if (typeof value === 'string') {
    if (isComponentSource(value)) out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectExportTargets(item, out);
  } else if (value && typeof value === 'object') {
    for (const item of Object.values(value as Record<string, unknown>))
      collectExportTargets(item, out);
  }
}
async function readPackageJson(root: string): Promise<PackageJsonData> {
  try {
    const parsed: unknown = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
    return parsed && typeof parsed === 'object' ? (parsed as PackageJsonData) : {};
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }
}
async function discoverEntries(root: string, pkg: PackageJsonData): Promise<string[]> {
  const targets: string[] = [];
  collectExportTargets(pkg.exports, targets);
  if (targets.length === 0 && typeof pkg.main === 'string' && isComponentSource(pkg.main))
    targets.push(pkg.main);
  if (targets.length > 0)
    return [...new Set(targets.map((entry) => entry.replace(/^\.\//, '')))].sort();
  try {
    const found = await readdir(path.join(root, 'src'), { recursive: true });
    return found
      .map(normalizePath)
      .filter(isComponentSource)
      .map((entry) => normalizePath(path.join('src', entry)))
      .sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}
export async function buildComponentPackage(
  options: ComponentPackageBuildOptions,
): Promise<BuiltComponentPackage> {
  const root = path.resolve(options.root);
  const outDir = options.outDir ? path.resolve(root, options.outDir) : path.join(root, 'dist');
  const pkg = await readPackageJson(root);
  const rawEntries = options.entries ?? (await discoverEntries(root, pkg));
  const entries = [...new Set(rawEntries.map((entry) => entry.replace(/^\.\//, '')))].sort();
  if (entries.length === 0) {
    throw new OpenElementError(
      'OE_COMPONENT_PACKAGE_BUILD_NO_ENTRIES',
      `No component entries found under ${root}.`,
      {
        reason: 'The package has no exports or src/*.tsx modules to compile.',
        fix: 'Declare component modules in package.json exports or pass entries.',
      },
    );
  }
  await mkdir(outDir, { recursive: true });
  const realOutDir = await realpath(outDir);
  let realRoot: string;
  try {
    realRoot = await realpath(root);
  } catch {
    realRoot = root;
  }
  const cemInputs: { readonly filePath: string; readonly source: string }[] = [];
  const outputFiles = new Map<string, string>();
  const usedNames = new Set<string>();
  const cssFiles = new Map<string, string>();
  for (const entry of entries) {
    if (!hasSafeRelativePath(entry)) {
      throw new OpenElementError(
        'OE_COMPONENT_PACKAGE_BUILD_BAD_ENTRY',
        `Component package entry must stay inside the package root: ${entry}`,
      );
    }
    const absoluteEntry = path.resolve(root, entry);
    const realEntry = await resolveContained(root, absoluteEntry);
    if (!realEntry) {
      throw new OpenElementError(
        'OE_COMPONENT_PACKAGE_BUILD_BAD_ENTRY',
        `Component package entry escapes the package root: ${entry}`,
      );
    }
    const source = await readFile(realEntry, 'utf8');
    const result = compileComponent(source, {
      filePath: absoluteEntry,
      styles: options.styles,
      stripSideEffectCss: true,
    });
    cemInputs.push({ filePath: entry, source });
    const parsed = path.parse(entry);
    let base = parsed.name;
    if (usedNames.has(base)) base = `${base}-${result.tag}`;
    let suffix = 1;
    while (usedNames.has(base)) base = `${parsed.name}-${suffix++}`;
    usedNames.add(base);
    outputFiles.set(normalizePath(path.join(parsed.dir, `${base}.js`)), result.clientCode);
    for (const cssSpecifier of result.cssImports) {
      if (!cssSpecifier.startsWith('.')) continue;
      if (
        cssSpecifier.includes('\0') ||
        cssSpecifier.includes('\\') ||
        cssSpecifier.split('/').includes('..')
      ) {
        continue;
      }
      const cssSource = path.resolve(path.dirname(absoluteEntry), cssSpecifier);
      let realCss: string;
      try {
        realCss = await realpath(cssSource);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        continue;
      }
      if (!isWithinRoot(realRoot, realCss)) {
        throw new OpenElementError(
          'OE_COMPONENT_PACKAGE_BUILD_BAD_ENTRY',
          `Component package stylesheet escapes the package root: ${cssSpecifier}`,
        );
      }
      const text = await readFile(realCss, 'utf8');
      const relativeCss = normalizePath(path.relative(realRoot, realCss));
      if (hasSafeRelativePath(relativeCss)) cssFiles.set(relativeCss, text);
    }
  }
  const cem = extractCem(cemInputs);
  const manifest: ComponentManifest = {
    schemaVersion: '1.0.0',
    ...((pkg.name ?? options.name) ? { name: pkg.name ?? options.name } : {}),
    ...((pkg.version ?? options.version) ? { version: pkg.version ?? options.version } : {}),
    components: cem.modules.flatMap((module) => module.declarations ?? []),
    modules: cem.modules,
  };
  const written: string[] = [];
  for (const [relative, content] of [...outputFiles, ...cssFiles]) {
    if (!hasSafeRelativePath(relative)) {
      throw new OpenElementError(
        'OE_COMPONENT_PACKAGE_BUILD_BAD_ENTRY',
        `Component package output must stay inside outDir: ${relative}`,
      );
    }
    const target = path.resolve(realOutDir, relative);
    if (!isWithinRoot(realOutDir, target)) {
      throw new OpenElementError(
        'OE_COMPONENT_PACKAGE_BUILD_BAD_ENTRY',
        `Component package output escapes outDir: ${relative}`,
      );
    }
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content, 'utf8');
    written.push(relative);
  }
  await writeFile(path.join(realOutDir, 'component-manifest.json'), jsonText(manifest), 'utf8');
  await writeFile(path.join(realOutDir, 'custom-elements.json'), jsonText(cem), 'utf8');
  written.push('component-manifest.json', 'custom-elements.json');
  return { manifest, componentManifest: manifest, cem, files: written.sort() };
}
