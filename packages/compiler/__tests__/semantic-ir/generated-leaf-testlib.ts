/**
 * Shared helpers for the generated-leaf emitter unit suites.
 *
 * Split out of `generated-leaf.test.ts` (Alpha18 wave 3b): the compile +
 * leaf-module builders and the diagnostic-code helper live here once; the
 * three emitter suites own the assertions. Extracted verbatim.
 */

import { expect } from 'vitest';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { generateLeafModule } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { ELEMENT_CLASSIFIER as CLASSIFIER } from './testlib/element-classifier.ts';

export const FILE = '/proj/src/leaf.tsx';

export function generate(source: string): GeneratedLeafModule {
  const front = compileFunctionModule(source, FILE, {
    importClassifier: CLASSIFIER,
  });
  expect(front.diagnostics, 'frontend admission').toEqual([]);
  return generateLeafModule(front.module!);
}

export function codes(result: GeneratedLeafModule): string[] {
  return result.diagnostics.map((diagnostic) => diagnostic.code);
}

export const COUNTER = `import { signal, computed } from '@openelement/element';
function Counter(props) {
  const count = signal(0);
  const doubled = computed(() => count.value * 2);
  return (
    <section data-count={count.value}>
      <p title={props.label}>{props.label}: {count.value} / {doubled.value}</p>
    </section>
  );
}
`;
