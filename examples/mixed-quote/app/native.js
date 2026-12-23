import { register, updateQuantity } from './register.js';
const editor = document.querySelector('order-editor');
editor.addEventListener('quantity-change', ({ detail }) => updateQuantity(editor, detail));
register();
