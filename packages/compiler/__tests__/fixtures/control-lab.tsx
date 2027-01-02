import { onConnect, signal, useHost } from '@openelement/element';

export default function ControlLab() {
  const show = signal(true);
  const items = signal([
    { id: 'a', label: 'Alpha' },
    { id: 'b', label: 'Beta' },
    { id: 'c', label: 'Gamma' },
  ]);

  onConnect(() => {
    const host = useHost();
    const reverse = () => {
      items.value = [...items.value].reverse();
    };
    host.addEventListener('reverse-list', reverse);
    return () => host.removeEventListener('reverse-list', reverse);
  });

  return (
    <div class='lab'>
      <button
        type='button'
        class='toggle'
        onClick={() => {
          show.value = !show.value;
        }}
      >
        Toggle
      </button>
      <div class='cond'>
        {show.value ? (
          <p class='branch-a'>A: {show.value ? 'shown' : 'hidden'}</p>
        ) : (
          <p class='branch-b'>B</p>
        )}
      </div>
      <ul class='rows'>
        {items.value.map((item, idx) => (
          <li key={item.id} class='row' data-id={item.id}>
            <input class='row-input' type='text' aria-label={item.label} />
            <span class='row-label'>
              {item.label}:{idx}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
