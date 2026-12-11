export interface Order {
  product: string;
  unitPrice: number;
  quantity: number;
}
export const initialOrder: Order = { product: 'Notebook', unitPrice: 25, quantity: 1 };
