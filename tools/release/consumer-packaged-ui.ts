/** Packed UI consumer: fresh TypeScript project installs the UI tarball and typechecks. */
import { proveUiBrowser } from './consumer-packaged-ui-browser.ts';
import { tmpdir } from 'node:os';
import {
  assertConsumerDoesNotResolveIntoRepository,
  assertPackedTarballsFresh,
  runConsumer,
  walkPackedDeclarations,
} from './consumer-packaged-shared.ts';
import { mkdtemp, rm } from 'node:fs/promises';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { formatJson } from '@openelement/element/build-utils';
import { cssExportSubpaths } from './check-package-artifacts-scans.ts';
import { ROOT_DEV_PINS } from '../lib/root-dev-pins.ts';
import { PACKAGE_VERSION } from '../repo/project-constants.ts';

const repoRoot = resolve(import.meta.dirname!, '../..');
const INSTALL_TIMEOUT_MS = 5 * 60_000;
const TYPES_TIMEOUT_MS = 5 * 60_000;

const uiTarball = join(repoRoot, 'packages', 'ui', `openelement-ui-${PACKAGE_VERSION}.tgz`);
const elementTarball = join(
  repoRoot,
  'packages',
  'element',
  `openelement-element-${PACKAGE_VERSION}.tgz`,
);
const protocolTarball = join(
  repoRoot,
  'packages',
  'protocol',
  `openelement-protocol-${PACKAGE_VERSION}.tgz`,
);
for (const tarball of [uiTarball, elementTarball, protocolTarball]) {
  if (!existsSync(tarball)) {
    throw new Error(
      `Missing packed release artifact: ${tarball} (run \`pnpm --dir tools/release run pack:dry-run\` first)`,
    );
  }
}
await assertPackedTarballsFresh([uiTarball, elementTarball, protocolTarball]);

const tmp = await mkdtemp(join(tmpdir(), 'openelement-packaged-ui-'));
try {
  writeFileSync(
    join(tmp, 'package.json'),
    formatJson({
      name: 'openelement-packed-ui-consumer',
      private: true,
      type: 'module',
      dependencies: {
        '@openelement/ui': `file:${uiTarball}`,
        '@openelement/element': `file:${elementTarball}`,
        // element's #1557 transitive workspace pin, satisfied locally.
        '@openelement/protocol': `file:${protocolTarball}`,
        typescript: ROOT_DEV_PINS.typescript,
      },
    }),
  );
  const install = await runConsumer(
    'npm',
    ['install', '--ignore-scripts', '--no-audit', '--no-fund'],
    tmp,
    { env: { NPM_CONFIG_CACHE: join(tmp, '.npm-cache') }, timeoutMs: INSTALL_TIMEOUT_MS },
  );
  if (!install.success) throw new Error(`Packed UI installation failed:\n${install.output}`);
  console.log(
    'PASS packaged-ui install — UI + element tarballs installed under an empty npm cache',
  );

  await assertConsumerDoesNotResolveIntoRepository(
    join(tmp, 'node_modules'),
    'Packed UI consumer',
    {
      requiredPackages: ['@openelement/ui', '@openelement/element'],
    },
  );
  console.log('PASS packaged-ui boundary — no dependency resolves into the repository');

  const uiDir = join(tmp, 'node_modules', '@openelement', 'ui');
  const cem = JSON.parse(readFileSync(join(uiDir, 'custom-elements.json'), 'utf8'));
  const entries = cem.modules.flatMap((module: { declarations: unknown[] }) => module.declarations);
  const block = entries.find((entry: { tagName: string }) => entry.tagName === 'open-code-block');
  if (
    entries.length !== 6 ||
    !block?.members.some((member: { name: string }) => member.name === 'copyLabel') ||
    block.attributes?.some((attr: { name: string }) => attr.name === 'copyLabel')
  ) {
    throw new Error('Expected six UI entries and property-only copyLabel');
  }
  writeFileSync(
    join(tmp, 'main.ts'),
    `import {
  OpenButton, OpenCodeBlock, OpenInput, OpenThemeToggle, manifest,
} from '@openelement/ui';
import OpenDialog from '@openelement/ui/open-dialog';
import OpenDropdown from '@openelement/ui/open-dropdown';
import { createLogger, type Logger, type ReadonlySignal } from '@openelement/element';
import type { JSX } from '@openelement/element/jsx-runtime';

${entries
  .map(
    ({ name, tagName }: { name: string; tagName: string }) =>
      `import { ${name} } from '@openelement/ui/${tagName}';
customElements.define('${tagName}', ${name});`,
  )
  .join('\n')}
new OpenCodeBlockElement().copyLabel = 'Copy code';
new OpenDropdownElement().anchorName = '--menu';
const log: Logger = createLogger('consumer');
log.info('ui consumer booted');

const label: ReadonlySignal<string> = null as unknown as ReadonlySignal<string>;
void label;

const authoredComponents = [
  OpenButton, OpenCodeBlock, OpenInput, OpenThemeToggle, OpenDialog, OpenDropdown,
] as const;
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends
  (<T>() => T extends B ? 1 : 2) ? true : false;
type Assert<T extends true> = T;
type ReturnsJsx<Component extends (props: never) => unknown> =
  Component extends unknown ? Equal<ReturnType<Component>, JSX.Element> : never;
type ComponentReturns = Assert<ReturnsJsx<(typeof authoredComponents)[number]>>;
const buttonVariant: Parameters<typeof OpenButton>[0]['variant'] = 'primary';
void [authoredComponents, buttonVariant];
if (manifest.packageName !== '@openelement/ui') throw new Error('unexpected UI manifest');
`,
  );
  writeFileSync(
    join(tmp, 'tsconfig.json'),
    formatJson({
      compilerOptions: {
        strict: true,
        skipLibCheck: false,
        noEmit: true,
        module: 'NodeNext',
        moduleResolution: 'NodeNext',
        target: 'ES2022',
        lib: ['ES2022', 'DOM', 'DOM.Iterable'],
        types: [],
      },
      include: ['./main.ts'],
    }),
  );
  const types = await runConsumer(
    'node',
    ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.json'],
    tmp,
    { timeoutMs: TYPES_TIMEOUT_MS },
  );
  if (!types.success) throw new Error(`Packed UI consumer typecheck failed:\n${types.output}`);
  console.log(
    'PASS packaged-ui types — fresh TypeScript consumer typechecks against the packed UI declarations',
  );

  const pkgJson = JSON.parse(readFileSync(join(uiDir, 'package.json'), 'utf8'));
  const problems: string[] = [];
  const entryPaths: string[] = [];
  // Pure-CSS asset exports ship verbatim for consumer Tailwind @theme builds
  // and carry no declarations by nature — the same carve-out the artifact
  // scan and attw run apply (check-package-artifacts.ts cssExportSubpaths).
  const cssSubpaths = new Set(cssExportSubpaths(pkgJson.exports));
  for (const [subpath, conditions] of Object.entries(pkgJson.exports ?? {})) {
    if (cssSubpaths.has(subpath) || subpath === './agent-docs.json') continue;
    const cond = conditions as Record<string, string>;
    const typesTarget = cond.types;
    if (typeof typesTarget !== 'string') {
      problems.push(`export '${subpath}' has no types condition`);
      continue;
    }
    entryPaths.push(join(uiDir, typesTarget));
  }
  // The shared packed-declaration walker: leak scan over every specifier,
  // resolution over type-bearing edges only (same semantics as the router and
  // element legs).
  const { modules, problems: walkProblems } = walkPackedDeclarations({ entries: entryPaths });
  problems.push(...walkProblems);
  if (problems.length > 0) {
    throw new Error(`Packed @openelement/ui declaration graph violations:\n${problems.join('\n')}`);
  }
  console.log(`PASS packaged-ui declarations — ${modules} declaration modules resolved clean`);
  await proveUiBrowser(tmp);
} finally {
  await rm(tmp, { recursive: true });
}
