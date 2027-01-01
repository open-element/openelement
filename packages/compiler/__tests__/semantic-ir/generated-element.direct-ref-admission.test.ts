/**
 * B4-17 direct-driver admission: ref handles, ref callbacks and top-level
 * effects stay on the lightweight direct factories across shadow/light and
 * dev/production shapes, while the genuinely unsupported features still fall
 * back to the generic generated-element shell.
 */

import { describe, expect, test } from 'vitest';
import { compileGeneratedElementCrossModuleIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { directElementFactory } from '../../src/internal/compiler/semantic-ir/generated-element/emit-shadow-driver.ts';
import type { FunctionModelModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import type { GeneratedLeafModule } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';

interface RefEffectVariant {
  readonly name: string;
  readonly tag: string;
  readonly root: 'shadow' | 'light';
  readonly config: string;
  readonly propsParam: boolean;
  readonly envHook: boolean;
  readonly clientBundle: boolean;
  readonly factory: string;
}

const REF_EFFECT_VARIANTS: readonly RefEffectVariant[] = [
  {
    name: 'shadow-projection',
    tag: 'oe-ref-projection',
    root: 'shadow',
    config: "root: 'shadow'",
    propsParam: false,
    envHook: false,
    clientBundle: false,
    factory: 'createDirectShadowElementClassWithProjection',
  },
  {
    name: 'shadow-client',
    tag: 'oe-ref-client',
    root: 'shadow',
    config: "root: 'shadow'",
    propsParam: false,
    envHook: false,
    clientBundle: true,
    factory: 'createDirectShadowClientLean',
  },
  {
    name: 'shadow-lean',
    tag: 'oe-ref-lean',
    root: 'shadow',
    config: "root: 'shadow'",
    propsParam: false,
    envHook: true,
    clientBundle: true,
    factory: 'createDirectShadowClientLean',
  },
  {
    name: 'scalar-shadow',
    tag: 'oe-ref-scalar-shadow',
    root: 'shadow',
    config: "root: 'shadow', properties: { seed: { default: 0 } }",
    propsParam: true,
    envHook: false,
    clientBundle: true,
    factory: 'createDirectScalarShadowClient',
  },
  {
    name: 'client-light',
    tag: 'oe-ref-client-light',
    root: 'light',
    config: "root: 'light', ssr: false",
    propsParam: false,
    envHook: false,
    clientBundle: true,
    factory: 'createDirectLightElementClass',
  },
  {
    name: 'scalar-light',
    tag: 'oe-ref-scalar-light',
    root: 'light',
    config: "root: 'light', properties: { seed: { default: 0 } }",
    propsParam: true,
    envHook: false,
    clientBundle: true,
    factory: 'createDirectScalarLightElementClass',
  },
];

function refEffectSource(variant: RefEffectVariant): string {
  const imports = ['effect', 'ref', 'signal', ...(variant.envHook ? ['onConnect'] : [])];
  const props = variant.propsParam ? '(props: { seed: number })' : '()';
  const seed = variant.propsParam ? '{props.seed}' : '';
  const env = variant.envHook ? 'onConnect((env) => { globalThis.__envHost = env.host; });' : '';
  return `
import { ${imports.join(', ')} } from '@openelement/element';
export const openElement = ({ ${variant.config} });
export default function Card${props} {
  const field = ref<HTMLInputElement>((element) => {
    globalThis.__journal.push(element === null ? 'null' : 'attach');
    return () => { globalThis.__journal.push('cleanup'); };
  });
  const count = signal(0);
  const show = signal(true);
  ${env}
  effect(() => {
    globalThis.__log.push(count.value);
    return () => { globalThis.__log.push(-count.value); };
  });
  return (
    <section>
      <input id="field" ref={field} />
      <input id="inline" ref={(element) => { if (element !== null) element.tabIndex = 0; }} />
      {show.value ? (
        <input id="branch" ref={(element) => { if (element !== null) element.dataset.ready = '1'; }} />
      ) : null}
      <button type="button" onClick={() => { count.value += 1; field.current?.focus(); }}>
        {count.value}${seed}
      </button>
    </section>
  );
}
`;
}

function compileSource(
  source: string,
  file: string,
  site: { readonly tag: string; readonly root?: 'shadow' | 'light' },
  clientBundle: boolean,
) {
  return compileGeneratedElementCrossModuleIfAdmitted(source, file, {
    site,
    componentModules: null,
    clientBundle,
  });
}

describe('B4-17 direct-driver ref + effect admission', () => {
  test.each(REF_EFFECT_VARIANTS)(
    '$name admits ref handles, ref callbacks and effect on $factory',
    (variant) => {
      const compiled = compileSource(
        refEffectSource(variant),
        `app/components/${variant.name}.tsx`,
        { tag: variant.tag, root: variant.root },
        variant.clientBundle,
      );
      expect(compiled, variant.name).not.toBeNull();
      const code = compiled!.code;
      expect(code, variant.name).toContain(`${variant.factory} as __oe_createElementClass`);
      expect(code, variant.name).not.toContain('createGeneratedElementClassWithFeatures');
      expect(code, variant.name).not.toContain('createGeneratedLightElementClassWithFeatures');
      expect(code, variant.name).not.toContain(
        'createGeneratedElementClass as __oe_createElementClass',
      );
      // The conditional subtree ref is emitted through the same ref channel.
      expect(code, variant.name).toContain('OEIR_LEAF_REF_HANDLER_INVALID');
    },
  );

  test('context, reusable JSX recipes, formAssociated and reflected properties stay generic', () => {
    const cases = [
      {
        name: 'context-provider',
        expectedFeature: 'createGeneratedElementContext as __oe_contextFeature',
        source: `
import { provideContext } from '@openelement/element';
export const openElement = ({ root: 'shadow' });
export default function Card() {
  provideContext('theme', () => 'dark');
  return <section>ok</section>;
}
`,
      },
      {
        name: 'reusable-recipe',
        expectedFeature: null,
        source: `
export const openElement = ({ root: 'shadow' });
export default function Card() {
  const row = <li>row</li>;
  return <ul>{row}</ul>;
}
`,
      },
      {
        name: 'form-associated',
        expectedFeature: 'GeneratedElementForm as __oe_formFeature',
        source: `
export const openElement = ({ root: 'shadow', formAssociated: true });
export default function Card() {
  return <section>ok</section>;
}
`,
      },
      {
        name: 'reflected-property',
        expectedFeature: 'generatedElementScalarProperties as __oe_propertiesFeature',
        source: `
export const openElement = ({
  root: 'shadow',
  properties: { seed: { default: 0, reflect: true } },
});
export default function Card(props: { seed: number }) {
  return <section>{props.seed}</section>;
}
`,
      },
    ] as const;
    for (const entry of cases) {
      const compiled = compileSource(
        entry.source,
        `app/components/${entry.name}.tsx`,
        { tag: `oe-fallback-${entry.name}`, root: 'shadow' },
        true,
      );
      expect(compiled, entry.name).not.toBeNull();
      expect(compiled!.code, entry.name).toContain(
        'createGeneratedElementClassWithFeatures as __oe_createElementClass',
      );
      expect(compiled!.code, entry.name).not.toContain('createDirectShadow');
      expect(compiled!.code, entry.name).not.toContain('createDirectScalarShadow');
      if (entry.expectedFeature !== null) {
        expect(compiled!.code, entry.name).toContain(entry.expectedFeature);
      }
    }
  });

  test('the html channel fails closed in direct-driver admission', () => {
    const span = { file: 'app/components/card.tsx', start: 0, end: 0, line: 1, column: 1 };
    const leaf = {
      hostFeatures: { context: false, states: false, ledger: false, rootClaim: true },
      requiresPropsChanged: false,
      requiredProps: [],
    } as unknown as GeneratedLeafModule;
    const options = {
      rootComponent: 'Card',
      root: 'shadow-open' as const,
      allowDirectDriver: true,
      clientBundle: true,
    };
    const moduleFor = (attributes: readonly unknown[]): FunctionModelModule =>
      ({
        file: 'app/components/card.tsx',
        components: [
          {
            name: 'Card',
            propsParam: null,
            resources: [],
            recipes: [],
            roots: [
              {
                kind: 'element',
                tag: 'div',
                attributes,
                children: [],
                span,
              },
            ],
            lifecycle: [],
            contextProviders: [],
            span,
          },
        ],
        expressions: { expressions: [] },
      }) as unknown as FunctionModelModule;
    const dynamic = (name: string, channel: string) => ({
      kind: 'dynamic',
      name,
      channel,
      expression: { id: 'expr', mode: 'tracked', span },
      span,
    });
    expect(directElementFactory(moduleFor([dynamic('ref', 'ref')]), leaf, options, false)).toBe(
      'createDirectShadowClientLean',
    );
    expect(
      directElementFactory(moduleFor([dynamic('innerHTML', 'html')]), leaf, options, false),
    ).toBeNull();
  });
});
