/**
 * Named gate definitions for the repo's multi-step gates.
 *
 * The gate coordinator (`gate.ts`) already prints one PASS/FAIL line per step
 * and fails closed; what it was still asked to do was carry dozens of steps in
 * a single package.json string, where the list is unreadable, unreviewable and
 * impossible to run partially. A descriptor keeps the SAME ordered step list
 * and groups it into contiguous, named phases:
 *
 * - the flattened step order is byte-for-byte the historical order (pinned by
 *   `gate-descriptors.test.ts`, so the migration provably changed no command);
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

const RELEASE = {
  name: 'release',
  summary:
    'The release train: release-line manifests, generated surfaces, boundary/security checks, ' +
    'the built site, retired/ABI gates, packed fixtures, browser suites and the payload budget.',
  phases: [
    {
      name: 'release-line',
      steps: [
        '@openelement/ui#ui-manifest:check',
        '@openelement/ui#ui-cem:check',
        '@openelement/www#check:theme-init',
        '@openelement/tools-repo#generate:all',
      ],
    },
    {
      name: 'generated-surfaces',
      steps: [
        '@openelement/www#check:api-reference',
        '@openelement/www#check:errors',
        '@openelement/www#check:error-codes',
        '@openelement/www#check:install-command',
        '@openelement/www#check:content-data',
        '@openelement/www#check:article-routes',
        '@openelement/tools-repo#generator-gates:check',
        '@openelement/tools-repo#product:classification:check',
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
        '@openelement/tools-repo#release:state-machine:check',
        '@openelement/tools-release#registry-drift:check',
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
        '@openelement/www#check:retired-url',
        '@openelement/tools-repo#component-package:build:check',
        '@openelement/tools-repo#component-abi:check',
        // A18-04 I3: the stock consumer harness is load-bearing evidence (the
        // no-adapter stock path exercises precompiled component packages end to
        // end); a regression there must turn the release gate red, not wait for
        // a manual run. Its tarball freshness check is the same one the packed
        // consumers use.
        '@openelement/tools-repo#component-abi:stock-consumer:check',
        // A18-05 (#1837): the exact-version compatibility matrix. Four real cells
        // (two compiled-package generations × two element runtimes) built from the
        // pinned npm/Alpha17-tree artifacts in a git-ignored, hash-verified cache:
        // matching cells consume, cross-version cells fail closed with the coded
        // runtime-pin diagnostic and nothing emitted. It needs the npm registry and
        // the pinned Alpha17 commit, so it reports UNRUN (never PASS) when the
        // environment cannot provide them.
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
        '@openelement/fixture-site-light-probe#gate',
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
        'check:dep-age',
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
      // Alpha18 fixtures-reducibility S3 merged `router-base-path` into
      // `router-static-only`: one fixture package now builds twice (root build
      // for the zero-island check, `/sub/` build for `base-path.spec.ts`), and
      // the merged `@openelement/fixture-router-static-only#gate` (release
      // `fixtures` phase) runs both builds plus the three-engine base-path
      // browser proof. The former `@openelement/fixture-router-base-path#gate`
      // row is retired with the package; its coverage has one owner, the
      // merged static-only gate.
      steps: ['@openelement/fixture-router-request-time#gate', '@openelement/element#browser:gate'],
    },
  ],
} as const satisfies GateDescriptor;

const PACKED = {
  name: 'packed',
  summary:
    'The packed tarball proof set: staged release packages, every packed consumer leg, and the ' +
    'third-party web-component fixture.',
  phases: [
    {
      name: 'staging',
      steps: [
        '@openelement/tools-repo#generate:all',
        '@openelement/tools-release#typecheck',
        '@openelement/tools-release#pack:dry-run',
        '@openelement/tools-release#package-artifacts:check:prepacked',
        '@openelement/tools-release#pack-surface:check',
      ],
    },
    {
      name: 'consumers',
      steps: [
        '@openelement/tools-release#consumer:packaged',
        '@openelement/tools-release#consumer:packaged-app',
        '@openelement/tools-release#consumer:packaged-router',
        '@openelement/tools-release#consumer:packaged-element',
        '@openelement/tools-release#consumer:packaged-ui',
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
} as const satisfies GateDescriptor;

/** Every descriptor the coordinator can run, keyed by its CLI name. */
export const GATE_DESCRIPTORS: Readonly<Record<string, GateDescriptor>> = {
  release: RELEASE,
  source: SOURCE,
  packed: PACKED,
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
