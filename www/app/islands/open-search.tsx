/** Compiler-owned search view; browser behavior lives in open-search-controller.ts. */

import { onConnect, onDispose } from '@openelement/element/lifecycle';
import { defineIslandConfig } from '@openelement/router';
import {
  clearSearchInput,
  closeSearch,
  closeSearchFromResults,
  handleDialogClosed,
  installSearch,
  openSearch,
  searchFromInput,
  searchSuggestedTerm,
  uninstallSearch,
} from '../site-ui/open-search-controller.ts';
import type { SearchHost } from '../site-ui/open-search-shared.ts';

// Keep the view row local so the compiler can infer the array property.
interface SearchHitRow {
  key: string;
  href: string;
  section: string;
  title: string;
  /** Pre-split around the matched term so the view can own the `<mark>`. */
  before: string;
  match: string;
  after: string;
}

export const openElement = defineIslandConfig({
  // The header and its CSS share the document tree.
  root: 'light',
  hydrate: 'load',
  ssr: true,
  // The layout seeds localized labels at SSR; the controller writes result state.
  properties: {
    locale: { reflect: true, attribute: 'locale', default: 'en' },
    triggerLabel: { attribute: 'trigger', default: 'Search' },
    dialogLabel: { attribute: 'dialog', default: 'Search' },
    inputLabel: { attribute: 'input', default: 'Search documentation' },
    placeholder: { attribute: 'placeholder', default: 'Search documentation...' },
    resultsLabel: { attribute: 'results', default: 'Search results' },
    emptyMessage: { attribute: 'empty', default: 'Type at least 2 characters to search' },
    message: { attribute: 'message', default: '' },
    clearLabel: { attribute: 'clear', default: 'Clear' },
    closeLabel: { attribute: 'close', default: 'Close dialog' },
    resultCount: { attribute: false, default: '' },
    suggestionLabel: { attribute: 'suggestion-label', default: 'Try:' },
    term1: { attribute: 'term1', default: '' },
    term2: { attribute: 'term2', default: '' },
    term3: { attribute: 'term3', default: '' },
    docsHref: { attribute: 'docs-href', default: '/docs/' },
    docsLabel: { attribute: 'docs-label', default: 'Browse the docs index' },
    hasHits: { attribute: false, default: false },
    searching: { attribute: false, default: false },
    hits: { attribute: false, default: [] },
  },
});

function OpenSearch(props: {
  locale: string;
  triggerLabel: string;
  dialogLabel: string;
  inputLabel: string;
  placeholder: string;
  resultsLabel: string;
  emptyMessage: string;
  message: string;
  clearLabel: string;
  closeLabel: string;
  resultCount: string;
  suggestionLabel: string;
  term1: string;
  term2: string;
  term3: string;
  docsHref: string;
  docsLabel: string;
  hasHits: boolean;
  searching: boolean;
  hits: SearchHitRow[];
}) {
  // Every controller helper is host-keyed. A LIGHT root has no shadow boundary,
  // so `getRootNode().host` would hand back the Document; the host is the nearest
  // `open-search` ancestor of the event target. Declared as a component-local
  // const arrow (the idiom this lane admits) and read only inside event handlers,
  // never in a tracked JSX slot (compiled slot updates).
  const hostOf = (event: Event): SearchHost =>
    (event.currentTarget as HTMLElement).closest('open-search') as SearchHost;

  onConnect((env) => {
    installSearch(env.host as SearchHost);
    // The class lane's `disconnectedCallback` was this exact point: the
    // connection-scope signal aborts at the start of a disconnect, so a reconnect
    // reinstalls against a fresh state object. `uninstallSearch` is guarded by its
    // own state map, so the dispose below is a no-op after this already ran.
    env.signal.addEventListener('abort', () => uninstallSearch(env.host as SearchHost), {
      once: true,
    });
  });
  onDispose((env) => {
    // Element teardown, the class lane's other release point: never leave the
    // module-level keydown listener behind a disposed host.
    uninstallSearch(env.host as SearchHost);
  });

  return (
    <div class='contents'>
      <button
        type='button'
        class='oe-search-trigger inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-full border-0 bg-transparent px-1.5 font-bold tracking-normal text-(length:--text-xs) text-foreground shadow-none transition-all hover:border-transparent hover:bg-primary/[5.44%] hover:text-primary'
        part='trigger'
        aria-label={props.triggerLabel}
        title='⌘K / Ctrl K'
        onClick={(event: Event) => openSearch(hostOf(event))}
      >
        <svg
          class='inline-block size-5'
          part='icon'
          aria-hidden='true'
          focusable='false'
          viewBox='0 0 16 16'
          fill='none'
          stroke='currentColor'
          stroke-width='1.5'
          stroke-linecap='round'
        >
          <circle cx='7' cy='7' r='4.5' />
          <path d='M10.5 10.5L14 14' />
        </svg>
        <kbd
          class='oe-search-kbd rounded-md border border-border px-1 py-0.5 font-mono text-(length:--font-size-micro) leading-none'
          part='shortcut'
          aria-hidden='true'
        >
          <span class='oe-search-kbd-apple'>⌘K</span>
          <span class='oe-search-kbd-other'>Ctrl K</span>
        </kbd>
      </button>

      {/* The native modal <dialog> is the panel: showModal() supplies the top
          layer, inert page, Escape/cancel, closedby="any" light dismiss and
          focus return; the controller only resets state on the dialog's
          `close` event (and adds the light-dismiss pointer fallback where
          `closedBy` is unsupported). No `display` is set on the closed
          dialog, so the UA's display:none stays the closed state. */}
      <dialog
        class='overlay panel mx-4 w-full max-w-[560px] overflow-hidden rounded-2xl border border-border bg-background shadow-[0_1rem_4rem_color-mix(in_srgb,var(--color-primary)_18%,transparent)]'
        aria-label={props.dialogLabel}
        closedby='any'
        data-pagefind-ignore
        onClose={(event: Event) => handleDialogClosed(hostOf(event))}
      >
        {/* Native WAI-ARIA combobox roles and relationships attach on open. */}
        <span id='open-search-results-label' class='sr-only'>
          {props.resultsLabel}
        </span>
        <div id='open-search-control' class='flex items-stretch'>
          <input
            type='text'
            id='open-search-input'
            class='search-input min-w-0 flex-1 border-0 bg-transparent px-3 py-3 text-(length:--text-base) text-foreground [font-family:inherit]'
            autofocus
            aria-label={props.inputLabel}
            placeholder={props.placeholder}
            autocapitalize='none'
            autocorrect='off'
            spellcheck='false'
            enterkeyhint='search'
            onInput={(event: Event) => searchFromInput(hostOf(event))}
          />
          <button
            type='button'
            id='open-search-clear'
            class='search-clear'
            aria-label={props.clearLabel}
            title={props.clearLabel}
            onClick={(event: Event) => clearSearchInput(hostOf(event))}
          >
            {props.clearLabel}
          </button>
          <button
            type='button'
            id='open-search-close'
            class='search-close inline-flex shrink-0 cursor-pointer items-center justify-center border-0 bg-transparent text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring'
            aria-label={props.closeLabel}
            title={props.closeLabel}
            onClick={(event: Event) => closeSearch(hostOf(event))}
          >
            {'×'}
          </button>
        </div>
        <div id='open-search-positioner' class='pointer-events-none z-[1]'>
          <div class='search-popover pointer-events-auto'>
            {/* The visible count sits outside the listbox, so the
                machine-owned role=listbox still owns only option children.
                It shares its text with the live region the controller writes. */}
            <div
              id='open-search-count'
              class='search-count-row flex items-center justify-between px-3 pt-3 font-mono text-(length:--font-size-micro) text-muted-foreground'
              hidden={!props.hasHits}
              data-count
            >
              {props.resultCount}
            </div>
            <div
              id='open-search-results'
              class='search-results overflow-y-auto py-3'
              onClick={(event: Event) => closeSearchFromResults(hostOf(event), event)}
            >
              <div
                class='px-3 py-6 text-center text-(length:--text-sm) text-muted-foreground empty:hidden'
                hidden={props.hasHits || props.searching}
                data-empty
              >
                {props.message}
                <div class='search-empty-help'>
                  <span class='search-empty-label'>{props.suggestionLabel}</span>
                  <span
                    class='search-empty-terms'
                    onClick={(event: Event) => searchSuggestedTerm(hostOf(event), event)}
                  >
                    <button type='button' class='search-suggestion' data-term={props.term1}>
                      {props.term1}
                    </button>
                    <button type='button' class='search-suggestion' data-term={props.term2}>
                      {props.term2}
                    </button>
                    <button type='button' class='search-suggestion' data-term={props.term3}>
                      {props.term3}
                    </button>
                  </span>
                  <a class='search-empty-docs' href={props.docsHref}>
                    {props.docsLabel}
                  </a>
                </div>
              </div>
              <div
                class='grid gap-3 p-3'
                hidden={!props.searching || props.hasHits}
                aria-hidden='true'
                data-skeleton
              >
                <span class='block h-8 rounded-md bg-muted' />
                <span class='block h-8 rounded-md bg-muted' />
                <span class='block h-8 rounded-md bg-muted' />
              </div>
              {props.hits.map((hit) => (
                <a
                  class='result block cursor-pointer p-3 text-inherit no-underline transition-[background] hover:bg-accent data-[highlighted]:bg-accent'
                  href={hit.href}
                  key={hit.key}
                >
                  <div class='mb-1 text-(length:--text-xs) tracking-widest text-muted-foreground uppercase'>
                    {hit.section}
                  </div>
                  <div class='mb-1 truncate text-(length:--text-sm) font-medium text-popover-foreground'>
                    {hit.title}
                  </div>
                  <div class='line-clamp-2 text-(length:--text-sm) leading-normal text-muted-foreground'>
                    {hit.before}
                    <mark class='search-hit-mark'>{hit.match}</mark>
                    {hit.after}
                  </div>
                </a>
              ))}
            </div>
          </div>
        </div>
        {/* Polite live region, empty at SSR. The controller writes the
            loading/result/no-result text with textContent only. */}
        <p
          id='open-search-status'
          class='sr-only'
          role='status'
          aria-live='polite'
          aria-atomic='true'
        ></p>
      </dialog>
    </div>
  );
}

export default OpenSearch;
