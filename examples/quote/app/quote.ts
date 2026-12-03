import { computed, signal } from '@openelement/element';

export const unitPrice = 25;
export function calculate(price: number, quantity: number): number {
  return price * quantity;
}
export function createQuote(price: number) {
  const quantity = signal(1);
  const total = computed(() => calculate(price, quantity.value));
  return { quantity, total, initialTotal: total.value };
}
