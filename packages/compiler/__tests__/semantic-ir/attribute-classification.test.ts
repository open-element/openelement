/** Intrinsic attribute precedence and its use by the function frontend. */

import { describe, expect, test } from 'vitest';
import {
  BOOLEAN_ATTRIBUTES,
  DOM_PROPERTY_NAMES,
  classifyIntrinsicAttribute,
} from '../../src/internal/compiler/semantic-core/attribute-classification.ts';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';

describe('classifyIntrinsicAttribute — production precedence', () => {
  test('key, ref and event handlers are binding channels', () => {
    expect(classifyIntrinsicAttribute('key', 'div')).toBe('key');
    expect(classifyIntrinsicAttribute('ref', 'div')).toBe('ref');
    expect(classifyIntrinsicAttribute('onClick', 'button')).toBe('event');
    expect(classifyIntrinsicAttribute('onInput', 'input')).toBe('event');
    // The event pattern is case-sensitive: lowercase `onclick` is not an event
    // channel (the production caller rejects it as an unsafe name first).
    expect(classifyIntrinsicAttribute('onclick', 'button')).toBe('attribute');
  });

  test('class, style and innerHTML are value-shape channels', () => {
    expect(classifyIntrinsicAttribute('class', 'div')).toBe('class');
    expect(classifyIntrinsicAttribute('style', 'div')).toBe('style');
    expect(classifyIntrinsicAttribute('innerHTML', 'div')).toBe('html');
    // Only the authored spelling is a value shape; `className` is normalized by
    // the production lowering before classification and is a plain attribute here.
    expect(classifyIntrinsicAttribute('className', 'div')).toBe('attribute');
  });

  test('boolean attributes match the lowercased authored name', () => {
    for (const name of ['readonly', 'disabled', 'checked', 'selected', 'required', 'hidden']) {
      expect(classifyIntrinsicAttribute(name, 'input'), name).toBe('boolean');
    }
    // The HTML parser folds attribute names, so the classification folds too.
    expect(classifyIntrinsicAttribute('READONLY', 'input')).toBe('boolean');
    expect(classifyIntrinsicAttribute('Disabled', 'button')).toBe('boolean');
  });

  test('DOM IDL properties are the property list plus value', () => {
    expect(classifyIntrinsicAttribute('value', 'input')).toBe('property');
    expect(classifyIntrinsicAttribute('value', 'div')).toBe('property');
    for (const name of ['files', 'indeterminate', 'scrollLeft', 'scrollTop']) {
      expect(classifyIntrinsicAttribute(name, 'input'), name).toBe('property');
    }
  });

  test('names in both lists resolve by production order: presence wins', () => {
    // `checked` / `selected` sit in BOOLEAN_ATTRIBUTES and DOM_PROPERTY_NAMES;
    // production checks boolean presence first, so the classifier must too.
    expect(classifyIntrinsicAttribute('checked', 'input')).toBe('boolean');
    expect(classifyIntrinsicAttribute('selected', 'option')).toBe('boolean');
    // `readOnly` is a DOM property spelling, but its lowercased form is the
    // boolean attribute, and the boolean branch runs first.
    expect(classifyIntrinsicAttribute('readOnly', 'input')).toBe('boolean');
  });

  test('data-*/aria-*/for/tabindex are plain HTML attributes, never properties', () => {
    for (const name of ['data-x', 'data-testid', 'aria-label', 'for', 'tabindex', 'title', 'id']) {
      expect(classifyIntrinsicAttribute(name, 'div'), name).toBe('attribute');
    }
    // tag participates only through the `<input value>` rule; it never turns a
    // common attribute into a property.
    expect(classifyIntrinsicAttribute('data-name', 'input')).toBe('attribute');
  });

  test('the <input value> rule sits in the same property branch as value', () => {
    // `name === 'value'` already covers the tag check; both paths must agree so
    // extracting the code cannot change `<input value>` behavior.
    expect(classifyIntrinsicAttribute('value', 'input')).toBe('property');
    expect(classifyIntrinsicAttribute('value', 'textarea')).toBe('property');
    // No other tag-specific rule exists.
    expect(classifyIntrinsicAttribute('disabled', 'input')).toBe('boolean');
    expect(classifyIntrinsicAttribute('disabled', 'button')).toBe('boolean');
  });
});

describe('the shared name lists agree with the classifier', () => {
  test('every boolean attribute name classifies as boolean', () => {
    for (const name of BOOLEAN_ATTRIBUTES) {
      expect(classifyIntrinsicAttribute(name, 'div'), name).toBe('boolean');
    }
  });

  test('every DOM property name classifies as property unless presence outranks it', () => {
    for (const name of DOM_PROPERTY_NAMES) {
      const expected = BOOLEAN_ATTRIBUTES.has(name.toLowerCase()) ? 'boolean' : 'property';
      expect(classifyIntrinsicAttribute(name, 'div'), name).toBe(expected);
    }
  });
});

describe('the function frontend consumes the shared classification', () => {
  test('lowers ordinary attributes, presence attributes and IDL properties through distinct channels', () => {
    const source = `function Field(props) {
  return (
    <input
      data-testid={props.testId}
      aria-label={props.label}
      readOnly={props.readonly}
      checked={props.checked}
      value={props.value}
      indeterminate={props.indeterminate}
    />
  );
}`;
    const result = compileFunctionModule(source, '/proj/src/attribute-classification.tsx');
    expect(result.diagnostics).toEqual([]);
    const input = result.module?.components[0]?.roots[0];
    if (input?.kind !== 'element') throw new Error('expected the frontend to lower an input');
    const channels = input.attributes.map((attribute) =>
      attribute.kind === 'dynamic' ? [attribute.name, attribute.channel] : [attribute.name],
    );
    expect(channels).toEqual([
      ['data-testid', 'attribute'],
      ['aria-label', 'attribute'],
      ['readOnly', 'boolean'],
      ['checked', 'boolean'],
      ['value', 'property'],
      ['indeterminate', 'property'],
    ]);
  });
});
