import * as island from './island.tsx';

/**
 * The harness app workload's SSR entry: the generated island's server content
 * producer rendered through the harness app's own module. `Root__ssr` is emitted by the compiler for the
 * staged island module, so it is not a source-level declaration; this entry
 * reads it through one typed boundary instead of calling an untyped import that
 * static analysis cannot see (CodeQL js/non-function-call).
 */
type SsrProducer = (props: Record<string, unknown>, host: Record<string, unknown>) => string;

const emitted = island as unknown as { Root__ssr: SsrProducer };

export function renderServerHtml(): string {
  return emitted.Root__ssr({}, { bindings: {} });
}
