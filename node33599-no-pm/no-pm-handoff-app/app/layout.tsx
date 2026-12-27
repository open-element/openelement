import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'app-layout',
  properties: { currentPath: { default: '' } },
});

export default function Layout(props: { currentPath: string }) {
  return (
    <div class='flex min-h-svh flex-col bg-paper'>
      <a class='sr-only focus:not-sr-only' href='#content'>
        Skip to content
      </a>
      <header class='site-head border-b border-line'>
        <div class='mx-auto w-full max-w-(--content-width) px-3 sm:px-10 flex min-h-16 flex-wrap items-center justify-between gap-x-2'>
          <a
            class='inline-flex min-h-11 items-center gap-1.5 text-sm font-bold tracking-tight sm:gap-2'
            href='/'
          >
            <img src='/openelement-mark.svg' alt='' width='32' height='32' />
            openElement
          </a>
          <nav aria-label='Main' class='flex gap-1.5 font-mono text-xs text-ink-soft sm:gap-6'>
            <a href='/' aria-current={props.currentPath === '/' ? 'page' : undefined}>
              Home
            </a>
            <a href='/about' aria-current={props.currentPath === '/about' ? 'page' : undefined}>
              About
            </a>
            <a href='/api/ping'>API ping</a>
          </nav>
        </div>
      </header>
      <main
        id='content'
        class='mx-auto w-full max-w-(--content-width) px-3 sm:px-10 grid flex-1 items-center py-12 sm:py-20'
      >
        <slot></slot>
      </main>
      <footer class='site-foot border-t border-line text-ink-soft'>
        <div class='mx-auto w-full max-w-(--content-width) px-3 sm:px-10 flex min-h-16 flex-wrap items-center justify-between gap-x-3 font-mono text-xs'>
          <a href='https://openelement.org'>openelement.org</a>
          <a href='https://openelement.org/guide/deployment/'>Deployment guide</a>
        </div>
      </footer>
    </div>
  );
}
