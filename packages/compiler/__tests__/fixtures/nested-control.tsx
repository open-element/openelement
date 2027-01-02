import { signal } from '@openelement/element';

export default function NestedControl() {
  const show = signal(true);
  const items = signal([
    { id: 'a', label: 'Alpha' },
    { id: 'b', label: 'Beta' },
  ]);

  return (
    <section class='nested'>
      <div class='outer'>
        {show.value ? (
          <div class='inner-wrap'>
            <span class='inner-label'>inner</span>
            {show.value && <em class='deep'>deep</em>}
            <ul class='nested-list'>
              {items.value.map((item) => (
                <li key={item.id} class='item'>
                  {item.label}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p class='off'>off</p>
        )}
      </div>
      <footer class='sibling'>sibling</footer>
      <button
        type='button'
        class='toggle'
        onClick={() => {
          show.value = !show.value;
        }}
      >
        toggle
      </button>
    </section>
  );
}
