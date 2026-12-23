import { httpApp } from '@openelement/router/vite/http';
export default { plugins: [httpApp({ server: 'orders.js', stylesheet: 'orders.css' })] };
