/**
 * Check the class model, lean runtime imports and authored channel refusals.
 * The browser suite exercises canonical coercion, claim and recipe children.
 */

import { describe, expect, test } from 'vitest';
import {
  compileFunctionModule,
  type FunctionModelComponent,
} from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { GENERATED_ELEMENT_IMPORT_CLASSIFIER } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { compileGeneratedRecipeModuleIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/recipe-module.ts';
import { CompiledElementError } from '../../src/internal/compiler/semantic-core/compiler-diagnostics.ts';

const FILE = '/proj/app/islands/page-class-channel.tsx';
const RECIPE_FILE = '/proj/app/components/text-field.tsx';

function sidecar(tag: string, properties: string): string {
  return (
    "import { defineIslandConfig } from '@openelement/router';\n" +
    'export const openElement = defineIslandConfig({\n' +
    `  tag: '${tag}',\n` +
    "  hydrate: 'load',\n" +
    "  root: 'shadow',\n" +
    `  properties: { ${properties} },\n` +
    '});\n'
  );
}

const CLASS_PROPERTIES = "active: { default: false }, tone: { default: 'plain' }";

/**
 * The CRM shape plus the two admitted value shapes: a conditional string, an
 * array of tokens, and a record. All three go through `classValueOf`, so the
 * generator emits the same compare-write for each.
 */
const CLASS_SOURCE =
  sidecar('page-class-channel', CLASS_PROPERTIES) +
  'function ClassPage(props: { active: boolean; tone: string }) {\n' +
  '  return (\n' +
  '    <section id="card" class={props.active ? "card card-active" : "card"}>\n' +
  '      <span id="tokens" class={[props.tone, props.active && "is-active"]}>x</span>\n' +
  '      <i id="record" class={{ base: true, hidden: !props.active }}>y</i>\n' +
  '    </section>\n' +
  '  );\n' +
  '}\n' +
  'export default ClassPage;\n';

function frontend(source: string, file = FILE) {
  const result = compileFunctionModule(source, file, {
    importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
  });
  expect(
    result.diagnostics,
    result.diagnostics.map((diagnostic) => `${diagnostic.code}: ${diagnostic.message}`).join('\n'),
  ).toEqual([]);
  expect(result.module).not.toBeNull();
  return result.module!;
}

function component(source: string, file = FILE): FunctionModelComponent {
  return frontend(source, file).components[0]!;
}

function compileElement(source: string, tag: string) {
  const compiled = compileGeneratedElementIfAdmitted(source, FILE, { site: { tag } });
  expect(compiled).not.toBeNull();
  return compiled!;
}

function compileError(source: string, tag: string): CompiledElementError {
  try {
    compileGeneratedElementIfAdmitted(source, FILE, { site: { tag } });
  } catch (error) {
    expect(error).toBeInstanceOf(CompiledElementError);
    return error as CompiledElementError;
  }
  throw new Error('expected the generated element lane to refuse the source');
}

describe('reactive class channel — model + artifact contract', () => {
  test('the class binding lowers to one dynamic class attribute per element', () => {
    const model = component(CLASS_SOURCE);
    const attributes: Array<{ name: string; channel: string }> = [];
    const visit = (nodes: readonly { kind: string }[]): void => {
      for (const node of nodes as unknown as Array<Record<string, unknown>>) {
        if (node['kind'] === 'element') {
          for (const attribute of node['attributes'] as Array<Record<string, unknown>>) {
            if (attribute['kind'] === 'dynamic') {
              attributes.push({
                name: String(attribute['name']),
                channel: String(attribute['channel']),
              });
            }
          }
          visit(node['children'] as Array<{ kind: string }>);
        }
      }
    };
    visit(model.roots as unknown as Array<{ kind: string }>);
    expect(attributes.filter((attribute) => attribute.name === 'class')).toEqual([
      { name: 'class', channel: 'class' },
      { name: 'class', channel: 'class' },
      { name: 'class', channel: 'class' },
    ]);
  });

  test('a module without the class channel does not acquire the class runtime import', () => {
    const plain =
      sidecar('page-class-plain', "tone: { default: 'plain' }") +
      'function PlainPage(props: { tone: string }) {\n' +
      '  return <p id="plain" data-tone={props.tone}>x</p>;\n' +
      '}\n' +
      'export default PlainPage;\n';
    const compiled = compileElement(plain, 'page-class-plain');
    expect(compiled.code).not.toContain('classValueOf');
  });
});

describe('reactive class channel — shared B2 recipe child', () => {
  test('the child lane still refuses the channels outside the slice', () => {
    const styled =
      'export function StyledChild(props: { tone: string }) {\n' +
      '  return <p style={props.tone}>x</p>;\n' +
      '}\n';
    let thrown: CompiledElementError | null = null;
    try {
      compileGeneratedRecipeModuleIfAdmitted(styled, RECIPE_FILE, {
        recipeModule: { components: ['StyledChild'] },
      });
    } catch (error) {
      thrown = error as CompiledElementError;
    }
    expect(thrown).toBeInstanceOf(CompiledElementError);
    expect(thrown!.diagnostics[0]!.message).toContain("'style' channel");
    expect(thrown!.diagnostics[0]!.code).toBe(
      'OEIR_GENERATED_ELEMENT_RECIPE_COMPONENT_UNSUPPORTED',
    );
  });

  test('the child lane still refuses lifecycle/condition shapes unchanged', () => {
    const conditional =
      'export function ConditionalChild(props: { empty: boolean }) {\n' +
      '  if (props.empty) return <p>x</p>;\n' +
      '  return <p>y</p>;\n' +
      '}\n';
    let thrown: CompiledElementError | null = null;
    try {
      compileGeneratedRecipeModuleIfAdmitted(conditional, RECIPE_FILE, {
        recipeModule: { components: ['ConditionalChild'] },
      });
    } catch (error) {
      thrown = error as CompiledElementError;
    }
    expect(thrown).toBeInstanceOf(CompiledElementError);
    expect(thrown!.diagnostics[0]!.message).toContain('condition or a list');
  });
});

describe('reactive class channel — source-located refusals', () => {
  test('a literal class plus a dynamic class on one element refuses', () => {
    const source =
      sidecar('page-class-mixed', CLASS_PROPERTIES) +
      'function MixedPage(props: { active: boolean; tone: string }) {\n' +
      '  return <p id="mixed" class="card" class={props.active ? "card active" : "card"}>x</p>;\n' +
      '}\n' +
      'export default MixedPage;\n';
    const error = compileError(source, 'page-class-mixed');
    const diagnostic = error.diagnostics[0]!;
    expect(diagnostic.code).toBe('OEC9042');
    expect(diagnostic.message).toContain('mutually exclusive');
    // The diagnostic points at the SECOND (dynamic) class attribute, not at 1:1.
    expect({ line: diagnostic.line, character: diagnostic.character }).toEqual({
      line: 9,
      character: 37,
    });
  });

  test('a literal class plus a SPREAD-carried class on one element refuses (G1 consistency)', () => {
    const source =
      sidecar('page-class-spread-mixed', CLASS_PROPERTIES) +
      'function SpreadMixedPage(props: { active: boolean; tone: string }) {\n' +
      '  const attrs = { class: props.tone };\n' +
      '  return <p id="spread-mixed" class="card" {...attrs}>x</p>;\n' +
      '}\n' +
      'export default SpreadMixedPage;\n';
    const error = compileError(source, 'page-class-spread-mixed');
    const diagnostic = error.diagnostics[0]!;
    // The one-class-value rule holds for every carrier, so an authored literal
    // is never silently overridden by a spread.
    expect(diagnostic.code).toBe('OEC9042');
    expect(diagnostic.message).toContain('mutually exclusive');
  });

  test('a dynamic style channel stays refused with the existing leaf code', () => {
    const source =
      sidecar('page-class-style', CLASS_PROPERTIES) +
      'function StylePage(props: { active: boolean; tone: string }) {\n' +
      '  return <p style={props.tone}>x</p>;\n' +
      '}\n' +
      'export default StylePage;\n';
    const error = compileError(source, 'page-class-style');
    expect(error.diagnostics[0]!.code).toBe('OEIR_LEAF_UNSUPPORTED_ATTRIBUTE');
    expect(error.diagnostics[0]!.message).toContain("attribute channel 'style'");
  });

  test('a class prop on a component reference stays refused', () => {
    const source =
      sidecar('page-class-ref', CLASS_PROPERTIES) +
      'function Child(props: { tone: string }) {\n' +
      '  return <b>{props.tone}</b>;\n' +
      '}\n' +
      'function RefPage(props: { active: boolean; tone: string }) {\n' +
      '  return <Child class={props.active ? "on" : "off"} tone={props.tone} />;\n' +
      '}\n' +
      'export default RefPage;\n';
    const error = compileError(source, 'page-class-ref');
    expect(error.diagnostics[0]!.code).toBe('OEIR_LEAF_UNSUPPORTED_ATTRIBUTE');
    expect(error.diagnostics[0]!.message).toContain("prop channel 'class'");
  });
});
