import { Root__ssr } from './island.tsx';

/**
 * The app's SSR entry: the generated island's server content producer rendered
 * through the app's own module (the packaged component's `ssr` phase is called
 * by the compiled parent, never by the consumer).
 */
export function renderServerHtml(): string {
  return Root__ssr({}, { bindings: {} });
}
