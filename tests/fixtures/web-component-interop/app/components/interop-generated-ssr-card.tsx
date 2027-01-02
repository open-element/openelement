/** @jsxImportSource @openelement/element */
import { onPropertyChange, signal } from '@openelement/element';
import './interop-generated-ssr-card.css';

/**
 * interop-generated-ssr-card — the generated shadow host SSR fixture island.
 *
 * Plain Beta 4 function component: the side-effect CSS import attaches to the
 * shadow root, `<template shadowrootmode="open">` selects Shadow DOM, and the
 * typed `title` / `note` props (with destructured parameter defaults) become
 * observed kebab-case attributes. The page passes them as literal host
 * attributes and supplies the `<span slot='x'>` light child that the shadow
 * `<slot name='x'>` projects after the DSD template.
 */
export default function InteropGeneratedSsrCard({
  title = '',
  note = '',
}: {
  id?: string;
  title?: string;
  note?: string;
}) {
  const heading = signal(title);
  const body = signal(note);
  onPropertyChange('title', (value) => {
    heading.value = String(value ?? '');
  });
  onPropertyChange('note', (value) => {
    body.value = String(value ?? '');
  });
  return (
    <template shadowrootmode='open'>
      <article part='card'>
        <h2 class='interop-styled'>{heading.value}</h2>
        <p>{body.value}</p>
        <slot name='x'></slot>
      </article>
    </template>
  );
}
