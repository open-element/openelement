/** Packed order-controls fixture. One instance edits one notebook order. */
import { computed, signal } from '@openelement/element';
import { onConnect } from '@openelement/element/lifecycle';

export const openElement = { root: 'shadow', properties: { locale: { default: 'en' } } };

export default function OrderForm(props: { locale: string }) {
  const quantity = signal(1);
  const valid = computed(
    () => Number.isInteger(quantity.value) && quantity.value >= 1 && quantity.value <= 5,
  );
  const zh = computed(() => props.locale === 'zh');
  const state = signal('editing');
  const locked = computed(() => state.value === 'saving' || state.value === 'saved');
  const label = computed(() => (zh.value ? '数量' : 'Quantity'));
  const total = computed(() => (valid.value ? String(quantity.value * 25) : '—'));
  const action = computed(() =>
    state.value === 'retry' ? (zh.value ? '重试' : 'Retry') : zh.value ? '保存' : 'Save',
  );
  const message = computed(() => {
    if (!valid.value) return zh.value ? '请输入 1 至 5' : 'Enter 1 to 5';
    if (state.value === 'saving') return zh.value ? '保存中' : 'Saving';
    if (state.value === 'saved') return zh.value ? '已保存' : 'Saved';
    if (state.value === 'retry') return zh.value ? '请重试' : 'Please retry';
    return '';
  });
  const attempt = { key: '', connection: undefined as AbortSignal | undefined };
  onConnect((env) => {
    attempt.connection = env.signal;
    return () => {
      if (state.value === 'saving') state.value = 'retry';
    };
  });
  const save = async (event: Event) => {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    const signal = attempt.connection;
    if (!signal || signal.aborted || locked.value || !valid.value) return;
    state.value = 'saving';
    try {
      attempt.key ||= globalThis.crypto.randomUUID();
      const response = await globalThis.fetch('/orders', {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': attempt.key },
        body: JSON.stringify({ quantity: quantity.value }),
      });
      if (!response.ok) throw Error('Save failed');
      const receipt = await response.json();
      if (signal.aborted) return;
      if (
        typeof receipt.id !== 'string' ||
        receipt.quantity !== quantity.value ||
        receipt.total !== quantity.value * 25
      )
        throw Error('Unexpected receipt');
      state.value = 'saved';
      form.dispatchEvent(
        new globalThis.CustomEvent('order-saved', {
          bubbles: true,
          composed: true,
          detail: { version: 1, id: receipt.id, quantity: receipt.quantity, total: receipt.total },
        }),
      );
    } catch {
      if (!signal.aborted) state.value = 'retry';
    }
  };
  return (
    <form onSubmit={save}>
      <label>
        {label.value}
        <input
          name='quantity'
          type='number'
          required
          min='1'
          max='5'
          value='1'
          disabled={state.value !== 'editing'}
          onInput={(event: Event) => {
            quantity.value = (event.currentTarget as HTMLInputElement).valueAsNumber;
          }}
        />
      </label>
      <output>{total.value}</output>
      <button part='save' type='submit' disabled={locked.value || !valid.value}>
        {action.value}
      </button>
      <p role='status'>{message.value}</p>
    </form>
  );
}
