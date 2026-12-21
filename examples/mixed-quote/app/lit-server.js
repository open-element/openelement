import { defineQuote } from './define-quote.js';
import { view, Lines, linesKey } from './lines.js';
import { total, Total, totalKey } from './total.js';

const linesHtml = defineQuote('quote-lines', Lines);
const totalHtml = defineQuote('quote-total', Total);

export function renderTotal(quantity, pending) {
  return { content: totalHtml(total(quantity), pending), key: totalKey };
}

export function renderLines(quantity) {
  return { content: linesHtml(view(quantity)), key: linesKey };
}
