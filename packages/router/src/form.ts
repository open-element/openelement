import type { JSX } from '@openelement/element/jsx-runtime';
import { OpenElementError } from '@openelement/protocol/errors';

/** Props for the `<Form>` component, the sole public form API. */
export interface FormProps {
  method?: 'get' | 'post';
  action?: string;
  enctype?: string;
  enhance?: boolean;
  id?: string;
  name?: string;
  novalidate?: boolean;
  autocomplete?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'aria-describedby'?: string;
  'aria-busy'?: boolean | 'true' | 'false';
  class?: string;
  children?: unknown;
}

/**
 * The page compiler lowers `<Form>` to a native `<form>` with optional
 * enhancement (`data-open-enhance`). Calling it directly at runtime means the
 * route source was not compiled by the OpenElement Vite plugin.
 */
export function Form(_props: FormProps): JSX.Element {
  throw new OpenElementError('Form must be compiled by the OpenElement Vite plugin', {
    code: 'OE_FORM_UNCOMPILED',
    phase: 'validation',
  });
}
