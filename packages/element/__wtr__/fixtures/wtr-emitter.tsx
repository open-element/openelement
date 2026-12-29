import { emit, signal } from '@openelement/element';

export const openElement = {
  root: 'shadow',
};

function WtrEmitter() {
  const result = signal('');
  return (
    <div>
      <button
        id='emit'
        type='button'
        onClick={() => {
          result.value = String(emit('seat-change', { count: 2 }));
        }}
      >
        Emit
      </button>
      <button
        id='cancel'
        type='button'
        onClick={() => {
          result.value = String(emit('cancelable-change', null, { cancelable: true }));
        }}
      >
        Cancel
      </button>
      <output id='result'>{result.value}</output>
    </div>
  );
}

export default WtrEmitter;
