/** Declarative Element lookup island for /reference*, /errors — zero manual DOM creation. */
import { signal } from '@openelement/element';
import { onConnect } from '@openelement/element/lifecycle';
import { defineIslandConfig } from '@openelement/router';
import { contentLocale, type SiteLocale } from '../site-ui/i18n.ts';
import { siteHref } from '../site-ui/site-url.ts';
import {
  collectPageRegistryEntries,
  connectReferencePanes,
  focusLocalHashTarget,
  formatRegistryStatus,
  matchRegistryEntries,
  REGISTRY_PAGE_SIZE,
  registryQueryFromSearch,
  type RegistryEntry,
} from '../site-ui/open-registry-lookup-controller.ts';

type CompactReferenceTuple = [
  pkgId: string,
  pkgName: string,
  subLabel: string,
  exportName: string,
  anchor: string,
];

interface LookupPackageOption {
  key: string;
  name: string;
}

interface LookupResultRow {
  key: string;
  href: string;
  text: string;
}

export const openElement = defineIslandConfig({
  tag: 'open-registry-lookup',
  root: 'light',
  hydrate: 'load',
  ssr: true,
  properties: {
    label: { default: '' },
    example: { default: '' },
    submit: { default: '' },
    hint: { default: '' },
    action: { default: '' },
    fallback: { default: '' },
    indexUrl: { attribute: 'index-url', default: '' },
    packages: { attribute: false, default: [] },
    packageLabel: { attribute: 'package-label', default: '' },
    allPackagesLabel: { attribute: 'all-packages-label', default: '' },
  },
});

function OpenRegistryLookup(props: {
  label: string;
  example: string;
  submit: string;
  hint: string;
  action: string;
  fallback: string;
  indexUrl: string;
  packages: LookupPackageOption[];
  packageLabel: string;
  allPackagesLabel: string;
}) {
  const results = signal<LookupResultRow[]>([]);
  const statusText = signal('');
  const showPaging = signal(false);
  const prevDisabled = signal(true);
  const nextDisabled = signal(true);
  const prevLabel = signal('Previous results');
  const nextLabel = signal('Next results');
  const queryRequired = signal(true);

  const session = {
    hostEl: null as HTMLElement | null,
    allEntries: [] as RegistryEntry[],
    matches: [] as RegistryEntry[],
    offset: 0,
    exactMode: false,
    locale: 'en' as SiteLocale,
    currentQuery: '',
    currentPackage: '',
    indexLoaded: false,
    indexPromise: null as Promise<void> | null,
    abortSignal: null as AbortSignal | null,
  };

  const ensureIndexLoaded = (): Promise<void> => {
    if (!props.indexUrl || session.indexLoaded) return Promise.resolve();
    if (session.indexPromise) return session.indexPromise;
    session.indexPromise = globalThis
      .fetch(props.indexUrl)
      .then((response) => (response.ok ? response.json() : []))
      .then((tuples: CompactReferenceTuple[]) => {
        if (session.abortSignal?.aborted) return;
        session.allEntries = tuples.map(([pkgId, pkgName, subLabel, exportName, anchor]) => ({
          key: anchor,
          label: exportName,
          context: `${pkgName} · ${subLabel}`,
          href: `${siteHref(`/reference/${pkgId}`, session.locale)}#${anchor}`,
          pkg: pkgName,
        }));
        session.indexLoaded = true;
        const input = session.hostEl?.querySelector<HTMLInputElement>('#registry-query');
        runSearch(input?.value ?? session.currentQuery, session.currentPackage);
      })
      .catch(() => {
        session.indexPromise = null;
        // Static package links remain usable when offline.
      });
    return session.indexPromise;
  };

  const syncView = () => {
    const shown = session.matches.slice(session.offset, session.offset + REGISTRY_PAGE_SIZE);
    results.value = shown.map((entry) => ({
      key: `${entry.key}-${entry.href}`,
      href: entry.href,
      text: entry.context ? `${entry.label} · ${entry.context}` : entry.label,
    }));
    const hasQuery = Boolean(session.currentQuery.trim() || session.currentPackage);
    showPaging.value = session.matches.length > REGISTRY_PAGE_SIZE;
    prevDisabled.value = session.offset === 0;
    nextDisabled.value = session.offset + REGISTRY_PAGE_SIZE >= session.matches.length;
    statusText.value = formatRegistryStatus(
      session.matches.length,
      session.offset,
      shown.length,
      hasQuery,
      session.exactMode,
      session.locale,
    );
  };

  const runSearch = (queryText: string, pkg: string) => {
    session.currentQuery = queryText;
    session.currentPackage = pkg;
    session.offset = 0;
    session.matches = matchRegistryEntries(session.allEntries, queryText, pkg, session.exactMode);
    syncView();
  };

  const focusFirstResult = () => {
    const form = session.hostEl?.querySelector('form');
    form?.scrollIntoView({ block: 'start' });
    session.hostEl
      ?.querySelector<HTMLAnchorElement>('#registry-results a')
      ?.focus({ preventScroll: true });
  };

  onConnect(({ host, signal: abortSignal }) => {
    session.hostEl = host;
    session.abortSignal = abortSignal;
    globalThis.queueMicrotask(() => {
      if (abortSignal.aborted) return;
      const page = host.closest<HTMLElement>('[data-registry]');
      if (!page) return;
      const doc = host.ownerDocument;
      session.locale = contentLocale(doc.documentElement.lang);
      prevLabel.value = session.locale === 'zh' ? '上一页' : 'Previous results';
      nextLabel.value = session.locale === 'zh' ? '下一页' : 'Next results';

      if (props.indexUrl) {
        session.exactMode = false;
        const input = host.querySelector<HTMLInputElement>('#registry-query');
        const initial = registryQueryFromSearch(doc.defaultView?.location.search ?? '');
        if (input && initial !== '' && input.value.trim() === '') {
          input.value = initial;
        }
        // Only fetch the 92 KB reference index eagerly if the URL already carries a query;
        // otherwise defer until the visitor focuses/types/changes package.
        if ((input?.value ?? '').trim() !== '') {
          void ensureIndexLoaded();
        }
      } else {
        const scanned = collectPageRegistryEntries(page);
        session.exactMode = scanned.exact;
        session.allEntries = scanned.entries;
        connectReferencePanes(page, abortSignal);
        const input = host.querySelector<HTMLInputElement>('#registry-query');
        const initial = registryQueryFromSearch(doc.defaultView?.location.search ?? '');
        if (input && initial !== '' && input.value.trim() === '') {
          input.value = initial;
        }
        runSearch(input?.value ?? '', session.currentPackage);
      }
    });
    abortSignal.addEventListener(
      'abort',
      () => {
        results.value = [];
        statusText.value = '';
        showPaging.value = false;
      },
      { once: true },
    );
  });

  return (
    <form
      class='mb-5 max-w-2xl scroll-mt-[calc(var(--nav-height)+1rem)]'
      role='search'
      aria-label={props.label}
      action={props.action}
      method='get'
      onSubmit={(event: Event) => {
        event.preventDefault();
        const input = session.hostEl?.querySelector<HTMLInputElement>('#registry-query');
        void ensureIndexLoaded().then(() => {
          runSearch(input?.value ?? session.currentQuery, session.currentPackage);
          const first = session.hostEl?.querySelector<HTMLAnchorElement>('#registry-results a');
          if (!first) return;
          if (session.matches.length === 1) first.click();
          else focusFirstResult();
        });
      }}
    >
      <label for='registry-query' class='mb-2 block text-sm font-semibold text-foreground'>
        {props.label}
      </label>
      <div class='flex gap-2'>
        <input
          class='min-h-11 min-w-0 flex-1 rounded-md border border-(--site-hairline-strong) bg-background px-3 font-mono text-base text-foreground placeholder:text-muted-foreground'
          id='registry-query'
          name='q'
          aria-describedby='registry-query-hint'
          type='search'
          placeholder={props.example}
          autocomplete='off'
          autocapitalize='none'
          autocorrect='off'
          spellcheck='false'
          enterkeyhint='search'
          required={queryRequired.value}
          onFocus={() => {
            void ensureIndexLoaded();
          }}
          onInput={(event: Event) => {
            const target = event.currentTarget as HTMLInputElement;
            session.currentQuery = target.value;
            void ensureIndexLoaded();
            if (session.indexLoaded || !props.indexUrl) {
              runSearch(target.value, session.currentPackage);
            }
          }}
          onPaste={(event: ClipboardEvent) => {
            if (!session.exactMode) return;
            const text = event.clipboardData?.getData('text/plain');
            if (!text || !/[\r\n]/.test(text)) return;
            event.preventDefault();
            const target = event.currentTarget as HTMLInputElement;
            target.setRangeText(
              text.replace(/[\r\n]+/g, ' '),
              target.selectionStart ?? target.value.length,
              target.selectionEnd ?? target.value.length,
              'end',
            );
            runSearch(target.value, session.currentPackage);
          }}
        />
        <button
          type='submit'
          class='min-h-11 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground'
        >
          {props.submit}
        </button>
      </div>
      {props.packages.length > 0 && (
        <div class='mt-3 flex flex-wrap items-center gap-x-3 gap-y-1'>
          <label for='registry-package' class='text-sm font-semibold text-foreground'>
            {props.packageLabel}
          </label>
          <select
            id='registry-package'
            class='min-h-11 max-w-full rounded-md border border-(--site-hairline-strong) bg-background px-3 text-base text-foreground'
            onFocus={() => {
              void ensureIndexLoaded();
            }}
            onChange={(event: Event) => {
              const value = (event.currentTarget as HTMLSelectElement).value;
              queryRequired.value = !value;
              session.currentPackage = value;
              void ensureIndexLoaded();
              if (session.indexLoaded || !props.indexUrl) {
                runSearch(session.currentQuery, value);
              }
            }}
          >
            <option value=''>{props.allPackagesLabel}</option>
            {props.packages.map((pkg) => (
              <option key={pkg.key} value={pkg.name}>
                {pkg.name}
              </option>
            ))}
          </select>
        </div>
      )}
      <p id='registry-query-hint' class='mt-2 mb-0 text-sm text-muted-foreground empty:hidden'>
        {props.hint}
      </p>
      <p class='registry-fallback-hint mt-2 mb-0 text-sm text-muted-foreground empty:hidden'>
        {props.fallback}
      </p>
      <p class='mt-2 mb-0 text-sm text-muted-foreground empty:hidden' role='status'>
        {statusText.value}
      </p>
      <ul id='registry-results' class='mt-2 mb-0 list-none divide-y divide-border p-0 empty:hidden'>
        {results.value.map((item) => (
          <li key={item.key}>
            <a
              class='block py-2 wrap-anywhere text-sm text-primary underline underline-offset-4'
              href={item.href}
              onClick={(event: MouseEvent) => {
                if (
                  event.defaultPrevented ||
                  event.metaKey ||
                  event.ctrlKey ||
                  event.shiftKey ||
                  event.altKey
                ) {
                  return;
                }
                const doc = session.hostEl?.ownerDocument;
                if (doc && focusLocalHashTarget(doc, item.href)) {
                  event.preventDefault();
                }
              }}
            >
              {item.text}
            </a>
          </li>
        ))}
      </ul>
      <div class='mt-2 flex gap-4' data-lookup-pages hidden={!showPaging.value}>
        <button
          type='button'
          class='min-h-11 text-sm text-primary underline underline-offset-4 disabled:text-muted-foreground disabled:no-underline'
          aria-controls='registry-results'
          data-lookup-prev
          disabled={prevDisabled.value}
          onClick={() => {
            session.offset = Math.max(0, session.offset - REGISTRY_PAGE_SIZE);
            syncView();
            focusFirstResult();
          }}
        >
          {prevLabel.value}
        </button>
        <button
          type='button'
          class='min-h-11 text-sm text-primary underline underline-offset-4 disabled:text-muted-foreground disabled:no-underline'
          aria-controls='registry-results'
          data-lookup-next
          disabled={nextDisabled.value}
          onClick={() => {
            session.offset += REGISTRY_PAGE_SIZE;
            syncView();
            focusFirstResult();
          }}
        >
          {nextLabel.value}
        </button>
      </div>
    </form>
  );
}

export default OpenRegistryLookup;
