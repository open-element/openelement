import { ref } from '@openelement/element';
import { styledLabel } from '../native/styled-label.ts';

/**
 * Shadow island whose label helper lives in a native TS module that imports a
 * Vite CSS sheet. The CSS arrives as a hashed document stylesheet in the head;
 * its `subpage-styled` rule styles the host element in the document tree.
 */
export default function SubpageStyled() {
  const button = ref<HTMLButtonElement>();
  const label = styledLabel();
  return (
    <template shadowrootmode="open">
      <button ref={button} type="button">
        {label}
      </button>
    </template>
  );
}
