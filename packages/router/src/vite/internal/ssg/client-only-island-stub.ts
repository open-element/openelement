/**
 * The SSR stub module emitted for a client-only island (`ssr: false` or
 * `hydrate: 'only'`).
 *
 * The stub carries the canonical pure object `openElement` sidecar and the
 * generic custom-element shell; it imports nothing from the Router runtime.
 */
import { quoteGeneratedJavaScriptValue } from './codegen-literals.ts';

export function clientOnlyIslandStubSource(tagName: string): string {
  return [
    `export const tagName = ${quoteGeneratedJavaScriptValue(tagName)};`,
    'export const openElement = { ssr: false };',
    `export default class OpenClientOnlyStub extends HTMLElement {
  connectedCallback() {
    if (!this.hasAttribute('data-client-only')) {
      this.setAttribute('data-client-only', 'true');
    }
  }
}`,
  ].join('\n');
}
