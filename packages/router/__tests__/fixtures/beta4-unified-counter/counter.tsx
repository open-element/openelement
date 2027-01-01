import { signal } from '@openelement/element';
import './counter.css';

export default function Counter({ start = 0 }: { start?: number }) {
  const count = signal(start);
  return (
    <div class='counter'>
      <button type='button' onClick={() => count.value++}>
        {count.value}
      </button>
    </div>
  );
}
