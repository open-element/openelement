import { expect, test } from 'vitest';
import { parseGateStep } from './gate.ts';
import { GATE_DESCRIPTORS, descriptorPhase, descriptorSteps } from './gate-descriptors.ts';

/**
 * The historical package.json gate argv, captured before the descriptor
 * migration (tools/repo@v0.44 baseline). This pin is the migration's proof:
 * moving a gate onto a descriptor must change no command and reorder no step.
 * Update the pin only when the gate list itself intentionally changes.
 */
const HISTORICAL: Readonly<Record<string, readonly string[]>> = {
  release: [
    '@openelement/ui#ui-manifest:check',
    '@openelement/ui#ui-cem:check',
    '@openelement/www#check:theme-init',
    '@openelement/tools-repo#generate:all',
    '@openelement/www#check:api-reference',
    '@openelement/www#check:errors',
    '@openelement/www#check:error-codes',
    '@openelement/www#check:install-command',
    '@openelement/www#check:content-data',
    '@openelement/www#check:article-routes',
    '@openelement/tools-repo#generator-gates:check',
    '@openelement/tools-repo#product:classification:check',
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
    'build',
    'site:build',
    '@openelement/www#check:nav',
    '@openelement/www#check:links',
    '@openelement/www#check:machine-paths',
    '@openelement/www#check:doc-figures',
    '@openelement/www#check:theme-tokens',
    '@openelement/www#check:content',
    '@openelement/www#check:doc-claims',
    '@openelement/tools-repo#retired-api:check',
    '@openelement/www#check:retired-url',
    '@openelement/tools-repo#component-package:build:check',
    '@openelement/tools-repo#component-abi:check',
    '@openelement/tools-repo#test:coverage:check',
    '@openelement/fixture-router-static-only#gate',
    '@openelement/fixture-router-native-framework#gate',
    '@openelement/fixture-router-ui-dogfood#gate',
    '@openelement/fixture-site-light-probe#gate',
    '@openelement/fixture-web-component-interop#typecheck',
    '@openelement/fixture-web-component-interop#test',
    '@openelement/element#browser:gate:full',
    '@openelement/e2e-starter-smoke#gate',
    '@openelement/fixture-router-nitro#typecheck',
    '@openelement/fixture-router-nitro#proof:node',
    '@openelement/fixture-router-nitro#proof:workers',
    '@openelement/www#e2e:browsers',
    '@openelement/tools-release#reference-payload:check',
  ],
  source: [
    '@openelement/www#check:theme-init',
    '@openelement/tools-repo#generate:all',
    '@openelement/www#typecheck',
    '@openelement/tools-repo#typecheck',
    'check:dep-age',
    '@openelement/element#test',
    '@openelement/router#test',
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
    '@openelement/tools-repo#interface:snapshot',
    '@openelement/fixture-router-request-time#gate',
    '@openelement/fixture-router-base-path#gate',
    '@openelement/element#browser:gate',
  ],
  packed: [
    '@openelement/tools-repo#generate:all',
    '@openelement/tools-release#typecheck',
    '@openelement/tools-release#pack:dry-run',
    '@openelement/tools-release#package-artifacts:check:prepacked',
    '@openelement/tools-release#pack-surface:check',
    '@openelement/tools-release#consumer:packaged',
    '@openelement/tools-release#consumer:packaged-app',
    '@openelement/tools-release#consumer:packaged-router',
    '@openelement/tools-release#consumer:packaged-element',
    '@openelement/tools-release#consumer:packaged-ui',
    '@openelement/tools-release#consumer:packaged-unocss',
    '@openelement/fixture-third-party-web-components#typecheck',
    '@openelement/fixture-third-party-web-components#smoke',
  ],
};

test('every descriptor flattens to the historical ordered gate argv', () => {
  for (const [name, steps] of Object.entries(HISTORICAL)) {
    const descriptor = GATE_DESCRIPTORS[name];
    expect(descriptor, `descriptor ${name}`).toBeDefined();
    // The migration's contract: no command changed, no step reordered.
    expect(descriptorSteps(descriptor), `descriptor ${name}`).toEqual(steps);
  }
});

test('every descriptor step is a dispatchable gate step', () => {
  for (const descriptor of Object.values(GATE_DESCRIPTORS)) {
    for (const phase of descriptor.phases) {
      for (const step of phase.steps) {
        expect(
          () => parseGateStep(step),
          `${descriptor.name}/${phase.name}: ${step}`,
        ).not.toThrow();
      }
    }
  }
});

test('phases are contiguous named slices that cover the list exactly once', () => {
  for (const descriptor of Object.values(GATE_DESCRIPTORS)) {
    const names = descriptor.phases.map((phase) => phase.name);
    expect(new Set(names).size, `${descriptor.name} phase names`).toBe(names.length);
    const flattened = descriptor.phases.flatMap((phase) => [...phase.steps]);
    expect(flattened, `${descriptor.name} flattened phases`).toEqual(descriptorSteps(descriptor));
    expect(descriptor.phases.every((phase) => phase.steps.length > 0)).toBeTruthy();
    // A phase lookup resolves every declared name and nothing else.
    for (const phase of descriptor.phases) {
      expect(descriptorPhase(descriptor, phase.name)).toBe(phase);
    }
    expect(descriptorPhase(descriptor, 'no-such-phase')).toBeUndefined();
  }
});

test('the gate list has no duplicate step (a duplicate would run twice)', () => {
  for (const descriptor of Object.values(GATE_DESCRIPTORS)) {
    const steps = descriptorSteps(descriptor);
    expect(new Set(steps).size, descriptor.name).toBe(steps.length);
  }
});
