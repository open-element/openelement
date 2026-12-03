import { total } from './pricing.js';

export interface Order {
  product: string;
  unitPrice: number;
  quantity: number;
}
export const initialOrder: Order = { product: 'Notebook', unitPrice: 25, quantity: 1 };
export function orderTotal(order: Order): number {
  return total(order.unitPrice, order.quantity);
}
