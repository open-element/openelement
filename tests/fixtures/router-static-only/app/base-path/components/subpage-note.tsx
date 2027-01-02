import { ref } from '@openelement/element';
import './subpage-note.css';

/**
 * Nested light component on the base-path home page. Its side-effect CSS
 * import is processed by Vite into a hashed document stylesheet declared in
 * the document head, so it is styled with no client JavaScript.
 */
export default function SubpageNote() {
  const note = ref<HTMLElement>();
  return (
    <span ref={note} class="subpage-note">
      noted
    </span>
  );
}
