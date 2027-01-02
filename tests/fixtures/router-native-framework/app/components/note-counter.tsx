import { signal } from '@openelement/element';
import './note-counter.css';

export default function NoteCounter() {
  const count = signal(0);

  return (
    <template shadowrootmode='open'>
      <div class='counter-row'>
        <button id='increment' type='button' onClick={() => (count.value = count.value + 1)}>
          +
        </button>
        <span id='count'>{count.value}</span>
      </div>
    </template>
  );
}
