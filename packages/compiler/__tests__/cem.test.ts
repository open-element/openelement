import { describe, expect, test } from 'vitest';
import { extractCem } from '../src/index.ts';

describe('Custom Elements Manifest extraction', () => {
  test('emits valid CEM v2.1.0 JSON for light and shadow components', () => {
    const counterSource = `import { emit, signal } from '@openelement/element';
export default function Counter({ start = 0, label = 'Count' }: { start?: number; label?: string }) {
  const count = signal(start);
  return (
    <button type="button" onClick={() => { count.value++; emit('change', count.value); }}>
      {label}: {count.value}
    </button>
  );
}`;
    const shadowSource = `import { emit, signal } from '@openelement/element';
export default function ShadowPanel({ title, elevated }: { title: string; elevated?: boolean }) {
  const open = signal(true);
  return (
    <template shadowrootmode="open">
      <h2>{title}</h2>
      <slot name="icon"></slot>
      <slot></slot>
      <button type="button" onClick={() => { open.value = !open.value; emit('toggle', open.value); }}>toggle</button>
    </template>
  );
}`;
    const manifest = extractCem([
      { filePath: 'app/components/counter.tsx', source: counterSource },
      { filePath: 'app/components/shadow-panel.tsx', source: shadowSource },
    ]);
    expect(manifest.schemaVersion).toBe('2.1.0');
    expect(manifest.modules).toHaveLength(2);

    const counterModule = manifest.modules[0]!;
    expect(counterModule.kind).toBe('javascript-module');
    expect(counterModule.path).toBe('app/components/counter.tsx');
    const counter = counterModule.declarations![0]!;
    expect(counter).toMatchObject({
      kind: 'class',
      name: 'Counter',
      tagName: 'oe-counter',
      customElement: true,
    });
    expect(counter.attributes?.map((attribute) => attribute.name)).toEqual(['start', 'label']);
    expect(counter.attributes?.[0]).toMatchObject({
      name: 'start',
      fieldName: 'start',
      type: 'number',
      default: '0',
    });
    expect(counter.attributes?.[1]).toMatchObject({
      name: 'label',
      fieldName: 'label',
      type: 'string',
      default: "'Count'",
    });
    expect(counter.members?.map((member) => member.name)).toEqual(['start', 'label']);
    expect(counter.events).toEqual([{ name: 'change', type: 'CustomEvent' }]);
    expect(counter.slots).toEqual([]);

    const shadowModule = manifest.modules[1]!;
    const shadow = shadowModule.declarations![0]!;
    expect(shadow.tagName).toBe('shadow-panel');
    expect(shadow.attributes?.map((attribute) => attribute.name)).toEqual(['title', 'elevated']);
    expect(shadow.attributes?.[0]).toMatchObject({
      name: 'title',
      fieldName: 'title',
      type: 'string',
    });
    expect(shadow.attributes?.[1]).toMatchObject({
      name: 'elevated',
      fieldName: 'elevated',
      type: 'boolean',
    });
    expect(shadow.slots?.map((slot) => slot.name)).toEqual(['icon', 'default']);
    expect(shadow.events).toEqual([{ name: 'toggle', type: 'CustomEvent' }]);

    const exportTags = shadowModule.exports
      ?.filter((entry) => entry.kind === 'custom-element-definition')
      .map((entry) => entry.name);
    expect(exportTags).toEqual(['shadow-panel']);
    expect(() => JSON.stringify(manifest)).not.toThrow();
  });
});
