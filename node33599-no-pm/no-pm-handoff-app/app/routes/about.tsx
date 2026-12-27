export default function AboutPage() {
  return (
    <div class='page-content'>
      <div>
        <h1 class='headline'>Static first, interactive where it counts</h1>
        <p class='mt-6 max-w-[44ch] text-lg text-ink-soft'>
          This page needs no JavaScript. It shares its layout with the{' '}
          <a class='text-brand underline underline-offset-4' href='/'>
            home page
          </a>
          .
        </p>
      </div>
      <section>
        <h2 class='mb-4 text-xl font-semibold'>Make a change</h2>
        <ul class='divide-y divide-line border-y border-line text-ink-soft'>
          <li class='py-4'>
            Copy the{' '}
            <a
              class='text-brand underline underline-offset-4'
              href='https://openelement.org/guide/getting-started/#build-a-page'
            >
              page example
            </a>{' '}
            into <code class='text-brand'>app/routes/hello.tsx</code> and visit{' '}
            <code class='text-brand'>/hello</code>.
          </li>
          <li class='py-4'>
            Add interactive islands in <code class='text-brand'>app/islands/</code>.
          </li>
          <li>
            <a
              class='inline-flex min-h-14 items-center text-brand underline underline-offset-4'
              href='/api/ping'
            >
              /api/ping
            </a>{' '}
            returns JSON on each request.
          </li>
        </ul>
      </section>
    </div>
  );
}

export const head = {
  title: 'About',
  description: 'A prerendered route with no client islands of its own.',
};
