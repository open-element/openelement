import { realpathSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { InlineConfig, Plugin } from 'vite';

// The stock CLI runs Phase 2 with configFile:false. Interpose only the Vite
// import from the installed client builder, leaving Phase 1 and SSR alone.
const clientBuilderUrl = new URL('./build-client.js', pathToFileURL(realpathSync(process.argv[1])))
  .href;
let viteUrl: string | undefined;
registerHooks({
  resolve(specifier, context, nextResolve) {
    const resolved = nextResolve(specifier, context);
    if (specifier !== 'vite' || context.parentURL !== clientBuilderUrl) return resolved;
    viteUrl = resolved.url;
    return { url: import.meta.url, shortCircuit: true };
  },
});

export async function build(config: InlineConfig) {
  const capture = process.env.OE_ABI_PRODUCTION_CAPTURE;
  if (viteUrl === undefined || capture === undefined) {
    throw new Error('The stock Phase 2 Leaf observer was not configured');
  }
  const vite = (await import(viteUrl)) as typeof import('vite');
  const leafId = vite.normalizePath(
    realpathSync(join(process.cwd(), 'node_modules/@acme/leaf-kit/dist/leaf.js')),
  );
  const observer: Plugin = {
    name: 'fixture:observe-production-leaf',
    enforce: 'post',
    transform: {
      // Follow Router's post-order recipe transform as well as its pre-order
      // compiler. Capture before bundle rendering and minification.
      order: 'post',
      handler(code, id) {
        if (id === leafId) writeFileSync(capture, code);
      },
    },
  };
  return vite.build({ ...config, plugins: [...(config.plugins ?? []), observer] });
}
