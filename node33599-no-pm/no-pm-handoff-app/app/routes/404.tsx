export default function NotFoundPage() {
  return (
    <div class='page-content'>
      <div>
        <h1 class='headline'>404</h1>
        <p class='mt-6 text-lg text-ink-soft'>No page matches this address.</p>
        <a class='action' href='/'>
          Back to the homepage
        </a>
      </div>
    </div>
  );
}

export const head = { title: '404 — openElement' };
export const render = 'dynamic';
