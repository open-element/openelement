import NotFoundPage from '../components/page-404.tsx';

export const render = 'dynamic';
export const head = { title: 'request-time fixture — not found' };

export default function Route404() {
  return <NotFoundPage />;
}
