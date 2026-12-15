import type { TrustedHtml } from '@openelement/element/html';

export function ReferenceLink(p: {
  href: string;
  label: string;
  code?: boolean;
  classes?: string;
}) {
  if (p.code)
    return (
      <a class={p.classes} href={p.href}>
        <code>{p.label}</code>
      </a>
    );
  return (
    <a class={p.classes} href={p.href}>
      {p.label}
    </a>
  );
}

export function OptionNote(p: { lang: string; description: string }) {
  return <span lang={p.lang}>{p.description}</span>;
}

export function ExportRow(p: {
  id: string;
  name: string;
  tags?: string;
  container: string;
  summary?: TrustedHtml;
  signature?: string;
  reference?: string;
  referenceLabel?: string;
  detail?: string;
  sourceLang?: string;
  notes?: TrustedHtml;
  options?: TrustedHtml;
  location?: string;
}) {
  return (
    <li class='ref-row' id={p.id} tabindex='-1'>
      <div>
        <span class='ref-name'>{p.name}</span>
        {p.tags ? <span class='ref-tags'>{p.tags}</span> : null}
      </div>
      <span class='ref-container'>{p.container}</span>
      {p.summary ? <p class='ref-summary' innerHTML={p.summary} trustedHtml /> : null}
      {p.signature ? (
        <pre class='ref-sig' tabindex='-1'>
          <code>{p.signature}</code>
        </pre>
      ) : null}
      {p.reference ? (
        <a
          class='ref-detail-toggle inline-flex items-center underline'
          href={p.reference}
          data-pagefind-ignore
        >
          {p.referenceLabel}
        </a>
      ) : p.detail ? (
        <details class='ref-detail'>
          <summary class='ref-detail-toggle' data-pagefind-ignore>
            {p.detail}
          </summary>
          {p.notes ? (
            <p class='ref-summary' lang={p.sourceLang} innerHTML={p.notes} trustedHtml />
          ) : null}
          {p.options ? <p class='ref-options' innerHTML={p.options} trustedHtml /> : null}
          {p.location ? <span class='ref-source'>{p.location}</span> : null}
        </details>
      ) : p.location ? (
        <span class='ref-source'>{p.location}</span>
      ) : null}
    </li>
  );
}

export function PackageGroup(p: {
  name: string;
  title: string;
  list: string;
  prefix: string;
  suffix: string;
  count: string;
  region: string;
  rows: TrustedHtml;
  enabled: boolean;
  browseClass: string;
  moreClass: string;
  hintClass?: string;
  hintId?: string;
  browse?: string;
  more?: string;
  top?: string;
  hint?: string;
}) {
  return (
    <section class='ref-group' aria-labelledby={p.title} data-ref-package={p.name}>
      <div class='ref-group-head'>
        <h3 class='ref-group-title' id={p.title}>
          {p.prefix}
          {p.suffix ? <wbr /> : null}
          {p.suffix}
        </h3>
        <span class='ref-group-count'>{p.count}</span>
      </div>
      {p.enabled ? (
        <button
          type='button'
          aria-controls={p.list}
          class={p.browseClass}
          data-ref-browse
          aria-describedby={p.title}
          aria-pressed='false'
          hidden
        >
          {p.browse}
        </button>
      ) : null}
      <div
        id={p.list}
        class='ref-group-scroll'
        role='region'
        tabindex='0'
        aria-label={p.region}
        aria-describedby={p.hintId}
      >
        <ul role='list' class='ref-list' innerHTML={p.rows} trustedHtml />
      </div>
      {p.enabled ? (
        <div class='border-t border-border bg-muted' data-ref-controls hidden>
          <button
            type='button'
            aria-controls={p.list}
            class={p.moreClass}
            data-ref-continue
            data-ref-more={p.more}
            data-ref-top={p.top}
          >
            {p.more}
          </button>
          <p class={p.hintClass}>
            <span>{p.hint}</span>
            <span data-ref-position />
          </p>
        </div>
      ) : null}
    </section>
  );
}

export function DiagnosticTitle(p: { id: string; title: string }) {
  return (
    <h2 id={p.id} class='m-0 text-2xl font-bold'>
      {p.title}
    </h2>
  );
}

export function DiagnosticHelp(p: { help: string }) {
  return <p class='mt-2 mb-4 max-w-[68ch] text-sm text-muted-foreground'>{p.help}</p>;
}

export function DiagnosticRow(p: {
  code: string;
  href: string;
  family?: string;
  message: string;
  messageLang?: string;
  messageLabel?: string;
  sourceLabel?: string;
  sourceLang?: string;
  check?: string;
  guideLabel?: string;
  guideHref?: string;
  nextStep: string;
  nextStepLabel: string;
  detail?: string;
  variants?: string;
  lang?: string;
  locationsLabel?: string;
  sites?: string;
  declarationLabel?: string;
  declarationHref?: string;
  declarationCode?: boolean;
}) {
  return (
    <article tabindex='-1' id={p.code}>
      <h3>
        <a href={p.href}>{p.code}</a>
      </h3>
      {p.family ? <p class='error-family'>{p.family}</p> : null}
      {p.messageLabel ? (
        <dl>
          <dt>{p.messageLabel}</dt>
          <dd lang={p.messageLang}>{p.message}</dd>
        </dl>
      ) : p.message ? (
        <p lang={p.messageLang}>
          {p.sourceLabel ? <b lang={p.sourceLang}>{p.sourceLabel}</b> : null}
          {p.message}
        </p>
      ) : null}
      {p.check ? (
        <a href={p.check}>{p.guideLabel}</a>
      ) : (
        <dl>
          <dt>{p.nextStepLabel}</dt>
          <dd>
            <p>{p.nextStep}</p>
            {p.guideHref ? <a href={p.guideHref}>{p.guideLabel}</a> : null}
          </dd>
        </dl>
      )}
      {p.detail ? (
        <details>
          <summary>{p.detail}</summary>
          <p lang={p.lang}>{p.variants}</p>
          <dl>
            <dt>{p.locationsLabel}</dt>
            <dd>{p.sites}</dd>
          </dl>
        </details>
      ) : null}
      {p.declarationCode ? (
        <a href={p.declarationHref}>
          <code>{p.declarationLabel}</code>
        </a>
      ) : p.declarationHref ? (
        <a href={p.declarationHref}>{p.declarationLabel}</a>
      ) : null}
    </article>
  );
}

export function DiagnosticBack(p: { href: string; label: string }) {
  return (
    <p class='mt-4 text-sm'>
      <a class='text-primary underline underline-offset-4' href={p.href}>
        {p.label}
      </a>
    </p>
  );
}

export function DiagnosticChecks(p: {
  id: string;
  title: string;
  items: { id: string; label: string; nextStep: string; href: string }[];
}) {
  return (
    <section aria-labelledby={p.id} class='mt-8'>
      <h3 id={p.id} class='text-xl font-bold'>
        {p.title}
      </h3>
      <dl class='text-sm'>
        {p.items.map((item) => (
          <div
            key={item.id}
            id={item.id}
            tabindex='-1'
            class='mt-4 scroll-mt-[calc(var(--nav-height)+1rem)]'
          >
            <dt class='font-semibold'>{item.label}</dt>
            <dd class='max-w-[68ch] text-muted-foreground'>
              <p>{item.nextStep}</p>
              <a class='text-primary underline underline-offset-4' href={item.href}>
                {item.label}
              </a>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
