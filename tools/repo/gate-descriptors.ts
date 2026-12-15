/**
 * Named gate definitions for the repo's multi-step gates.
 *
 * The gate coordinator (`gate.ts`) already prints one PASS/FAIL line per step
 * and fails closed; what it was still asked to do was carry dozens of steps in
 * a single package.json string, where the list is unreadable, unreviewable and
 * impossible to run partially. A descriptor keeps the SAME ordered step list
 * and groups it into contiguous, named phases:
 *
 * - migrated descriptors retain their historical order. The composite verify
 *   descriptor derives its source checks from the standalone gate;
 * - `--phase` runs one group, for local debugging and targeted evidence runs;
 *   CI keeps running the whole descriptor.
 *
 * A phase is a contiguous slice: reordering phases would change the gate's
 * execution order, which is itself a contract (generators before their checks,
 * build before site checks, browsers last).
 */

export interface GatePhase {
  readonly name: string;
  readonly steps: readonly string[];
}

export interface GateDescriptor {
  readonly name: string;
  readonly summary: string;
  readonly phases: readonly GatePhase[];
}

/** Flatten a descriptor to its ordered step list (the historical gate argv). */
export function descriptorSteps(descriptor: GateDescriptor): string[] {
  return descriptor.phases.flatMap((phase) => phase.steps);
}

/** The phase named `name`, or undefined when the descriptor has no such phase. */
export function descriptorPhase(descriptor: GateDescriptor, name: string): GatePhase | undefined {
  return descriptor.phases.find((phase) => phase.name === name);
}

// Compare the checked-in bytes before any site build can overwrite them.
const TRACKED_CHECKS = [
  '@openelement/ui#ui-manifest:check',
  '@openelement/ui#ui-cem:check',
  '@openelement/www#check:theme-init',
] as const;

const RELEASE = {
  name: 'release',
  summary:
    'The release train: release-line manifests, generated surfaces, boundary/security checks, ' +
    'the built site, retired/ABI checks, fixtures, browser suites and the payload budget.',
  phases: [
    {
      name: 'release-line',
      steps: [
        ...TRACKED_CHECKS,
        '@openelement/tools-repo#generate:all',
        '@openelement/tools-repo#release:state-machine:check',
        '@openelement/tools-release#registry-drift:check',
      ],
    },
    {
      name: 'generated-surfaces',
      steps: [
        '@openelement/www#check:api-reference',
        '@openelement/www#check:errors',
        '@openelement/www#check:install-command',
        '@openelement/www#check:content-data',
        '@openelement/www#check:article-routes',
        '@openelement/tools-repo#generator-gates:check',
      ],
    },
    {
      name: 'boundaries',
      steps: [
        '@openelement/www#typecheck',
        '@openelement/tools-release#graph:check',
        '@openelement/tools-repo#deps:vite-check',
        '@openelement/tools-repo#esm:boundary-check',
        '@openelement/tools-repo#export-files:check',
        '@openelement/tools-repo#url-pattern-list:provenance',
        '@openelement/tools-repo#signals:check-protocol-boundary',
        '@openelement/tools-repo#assets:check-provenance',
        '@openelement/tools-repo#workspace:links:check',
        '@openelement/tools-repo#seams:check',
        '@openelement/tools-repo#output-discipline:check',
        '@openelement/tools-repo#constitution-parity:check',
        '@openelement/tools-repo#validation:boundary-check',
        'check:file-size',
      ],
    },
    {
      name: 'site',
      steps: [
        'build',
        'site:build',
        '@openelement/www#check:nav',
        '@openelement/www#check:links',
        '@openelement/www#check:machine-paths',
        '@openelement/www#check:doc-figures',
        '@openelement/www#check:theme-tokens',
        '@openelement/www#check:content',
        '@openelement/www#check:doc-claims',
      ],
    },
    {
      name: 'retired-and-abi',
      steps: [
        '@openelement/tools-repo#retired-api:check',
        '@openelement/tools-repo#component-package:build:check',
        '@openelement/tools-repo#component-abi:check',
        // Test the published and candidate packages against both runtimes.
        // Matching pairs must render. Cross-version pairs must emit the coded
        // runtime mismatch and no build. Missing registry or pinned Git inputs
        // leave the matrix UNRUN, which fails the gate.
        '@openelement/tools-repo#component-abi:matrix:check',
        '@openelement/tools-repo#test:coverage:check',
      ],
    },
    {
      name: 'fixtures',
      steps: [
        '@openelement/fixture-router-static-only#gate',
        '@openelement/fixture-router-native-framework#gate',
        '@openelement/fixture-router-ui-dogfood#gate',
        '@openelement/fixture-web-component-interop#typecheck',
        '@openelement/fixture-web-component-interop#test',
      ],
    },
    {
      name: 'browser',
      steps: [
        '@openelement/element#browser:gate:full',
        '@openelement/e2e-starter-smoke#gate',
        '@openelement/fixture-router-nitro#typecheck',
        '@openelement/fixture-router-nitro#proof:node',
        '@openelement/fixture-router-nitro#proof:workers',
        '@openelement/www#e2e:browsers',
      ],
    },
    {
      name: 'payload',
      steps: ['@openelement/tools-release#reference-payload:check'],
    },
  ],
} as const satisfies GateDescriptor;

const SOURCE = {
  name: 'source',
  summary:
    'Source-level checks: generated surfaces, typechecks and unit suites, lint/docs indexes, ' +
    'the public interface snapshot, and the fixture/browser source gates.',
  phases: [
    {
      name: 'generated',
      steps: ['@openelement/www#check:theme-init', '@openelement/tools-repo#generate:all'],
    },
    {
      name: 'types-and-tests',
      steps: [
        '@openelement/www#typecheck',
        '@openelement/tools-repo#typecheck',
        '@openelement/element#test',
        '@openelement/router#test',
      ],
    },
    {
      name: 'lint-docs',
      steps: [
        '@openelement/tools-repo#lint:markdown',
        '@openelement/tools-repo#vp:selector-flags:check',
        '@openelement/tools-repo#seams:check',
        '@openelement/tools-repo#output-discipline:check',
        '@openelement/tools-repo#constitution-parity:check',
        '@openelement/tools-repo#shims:check',
        '@openelement/tools-repo#adr-index:check',
        '@openelement/tools-repo#docs-index:check',
        '@openelement/www#check:content-dates',
        '@openelement/www#check:doc-claims',
      ],
    },
    {
      name: 'snapshot',
      steps: ['@openelement/tools-repo#interface:snapshot'],
    },
    {
      name: 'fixtures-browser',
      steps: ['@openelement/fixture-router-request-time#gate', '@openelement/element#browser:gate'],
    },
  ],
} as const satisfies GateDescriptor;

// Root check runs Markdown lint, then root test builds the site (including
// generate:all) and runs the Element and Router Node projects.
const COVERED_BEFORE_SOURCE = new Set<string>([
  ...TRACKED_CHECKS,
  '@openelement/tools-repo#lint:markdown',
  '@openelement/tools-repo#generate:all',
  '@openelement/element#test',
  '@openelement/router#test',
]);

const VERIFY = {
  name: 'verify',
  summary: 'Full local verification with each Node project executed once.',
  phases: [
    { name: 'workspace', steps: ['check', ...TRACKED_CHECKS, 'test'] },
    {
      name: 'source',
      steps: descriptorSteps(SOURCE).filter((step) => !COVERED_BEFORE_SOURCE.has(step)),
    },
    { name: 'workers', steps: ['@openelement/fixture-router-nitro#proof:workers'] },
    {
      name: 'packed',
      steps: [
        '@openelement/tools-release#gate:packed',
        '@openelement/tools-release#consumer:packaged-site',
      ],
    },
  ],
} as const satisfies GateDescriptor;

// Both dry runs stage the same tarballs. The publish dry run also validates them with npm.
const packedGate = (name: 'packed' | 'packed-publish-dry-run'): GateDescriptor => ({
  name,
  summary:
    'The packed tarball proof set: staged release packages, the stock ABI and other packed consumers, and the ' +
    'third-party web-component fixture.',
  phases: [
    {
      name: 'staging',
      steps: [
        '@openelement/tools-repo#generate:all',
        '@openelement/tools-release#typecheck',
        name === 'packed'
          ? '@openelement/tools-release#pack:dry-run'
          : '@openelement/tools-release#publish:npm:dry-run',
        '@openelement/tools-release#package-artifacts:check:prepacked',
        '@openelement/tools-release#pack-surface:check',
      ],
    },
    {
      name: 'consumers',
      steps: [
        // The stock ABI harness installs the candidate tarballs and rejects
        // stale ones. Keep it downstream of the packed staging producer.
        '@openelement/tools-repo#component-abi:stock-consumer:check',
        '@openelement/tools-release#consumer:packaged',
        '@openelement/tools-release#consumer:packaged-app',
        '@openelement/tools-release#consumer:packaged-router',
        '@openelement/tools-release#consumer:packaged-element',
        '@openelement/tools-release#consumer:packaged-ui',
        '@openelement/tools-release#consumer:mixed-versions',
        '@openelement/tools-release#consumer:packaged-oros',
        '@openelement/tools-release#consumer:packaged-unocss',
      ],
    },
    {
      name: 'third-party',
      steps: [
        '@openelement/fixture-third-party-web-components#typecheck',
        '@openelement/fixture-third-party-web-components#smoke',
      ],
    },
  ],
});

// Installed consumers have their own generator inputs but seal the same site.
export const SITE_OUTPUT = {
  name: 'site-output',
  summary: 'Build the Router site, index its pages and seal the public output.',
  phases: [
    {
      name: 'router',
      steps: [
        '@openelement/www#build:router:framework',
        '@openelement/www#emit:reading-font-preloads',
      ],
    },
    { name: 'seal', steps: ['@openelement/www#pagefind', '@openelement/www#emit:sitemap'] },
  ],
} as const satisfies GateDescriptor;

/** Every descriptor the coordinator can run, keyed by its CLI name. */
export const GATE_DESCRIPTORS: Readonly<Record<string, GateDescriptor>> = {
  [SITE_OUTPUT.name]: SITE_OUTPUT,
  release: RELEASE,
  source: SOURCE,
  verify: VERIFY,
  packed: packedGate('packed'),
  'packed-publish-dry-run': packedGate('packed-publish-dry-run'),
};

/**
 * The ordered steps a `node …/gate.ts <argv>` invocation actually runs.
 *
 * A gate script has two shapes: an explicit step list (the tokens after
 * `gate.ts` ARE the steps) or a descriptor reference (`--descriptor <name>`,
 * optionally `--phase <phase>`), where the steps are the descriptor's own
 * phased list — the SAME expansion `gate.ts` executes. Reading the argv
 * literally would see `['--descriptor', 'source']` and report one bogus step,
 * so every reader of a gate script (the doc-claims authorities, the agent
 * contract validator, the generator-gate scan) resolves through this one
 * function instead of re-parsing package.json strings.
 *
 * Returns `undefined` when the argv is not a form the coordinator can execute:
 * a descriptor/phase name with no entry (gate.ts exits 2), a flag left without
 * its value, or `--print` (the coordinator prints the steps and runs nothing,
 * so the invocation executes no step at all).
 */
export function resolveGateArgv(argv: readonly string[]): string[] | undefined {
  const tokens = argv.filter((token) => token.length > 0);
  const descriptorFlag = tokens.indexOf('--descriptor');
  if (descriptorFlag === -1) return tokens;
  if (tokens.includes('--print')) return [];
  const name = tokens[descriptorFlag + 1];
  if (name === undefined || name.startsWith('--')) return undefined;
  const descriptor = GATE_DESCRIPTORS[name];
  if (descriptor === undefined) return undefined;
  const phaseFlag = tokens.indexOf('--phase');
  if (phaseFlag === -1) return descriptorSteps(descriptor);
  const phaseName = tokens[phaseFlag + 1];
  if (phaseName === undefined || phaseName.startsWith('--')) return undefined;
  const phase = descriptorPhase(descriptor, phaseName);
  if (phase === undefined) return undefined;
  return [...phase.steps];
}
