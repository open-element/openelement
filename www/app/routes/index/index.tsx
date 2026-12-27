import type { PageProps } from '@openelement/router';
import { trustedHtml, type TrustedHtml } from '@openelement/element';
import '../../components/open-counter.tsx';
import '../../components/open-copy-button.ts';
import '../../components/open-source-toggle.ts';
import '../../components/open-layer-strip.ts';
import '../../components/open-quote-preview.ts';
import { BRAND, SITE_ORIGIN, siteHead } from '#site-ui/head.ts';
import { contentLocale } from '#site-ui/i18n.ts';
import { REPOSITORY_URL } from '#site-ui/open-layout-navigation.ts';
import { siteHref } from '#site-ui/site-url.ts';
import { renderWaBadge, renderWaCallout } from '#site-ui/web-awesome-ssr.ts';
import { OPENELEMENT_VERSION } from '../../data/version.ts';
import { installCommand, homeHeroCodeHtml } from '../../data/_generated-page-code.ts';
import {
  DOC_FIGURE_GZIP_COMMAND,
  HOME_COUNTER_FIGURE,
  homeKilobytes,
} from '../../data/home-measurements.ts';
import { homeContent, type HomeCopy } from '#site-ui/home-content.ts';
import perfBaseline from '../../../e2e/perf-baseline.json' with { type: 'json' };

interface HomeHrefs {
  glossIsland: string;
  glossDsd: string;
  glossHydration: string;
  comparison: string;
  litInterop: string;
  start: string;
  docs: string;
  reference: string;
  deployment: string;
  changelog: string;
  releaseNotes: string;
}

interface HomeMeta {
  brand: string;
  origin: string;
  homeUrl: string;
  locale: string;
  version: string;
  command: string;
  hydrationValue: string;
  hydrationNote: string;
  labValue: string;
  sourceCue: string;
}

interface HomeStep {
  label: string;
  title: string;
  description: string;
  link: string;
  href: string;
}

export function PageHome(props: {
  copy: HomeCopy;
  hrefs: HomeHrefs;
  meta: HomeMeta;
  steps: HomeStep[];
  code: TrustedHtml;
  waBadgeHtml: TrustedHtml;
  waCalloutHtml: TrustedHtml;
}) {
  return (
    <div class='page-home' data-pagefind-body itemscope itemtype='https://schema.org/WebSite'>
      <meta itemprop='name' content={props.meta.brand} />
      <link itemprop='url' href={props.meta.homeUrl} />
      <meta itemprop='description' content={props.copy.headDescription} />
      <meta itemprop='inLanguage' content={props.meta.locale} />
      <section
        class='home-hero'
        itemprop='publisher'
        itemscope
        itemtype='https://schema.org/Organization'
      >
        <meta itemprop='name' content={props.meta.brand} />
        <link itemprop='url' href={props.meta.origin} />
        <div class='home-width home-hero-grid'>
          <div class='home-intro max-sm:pt-6!'>
            <a class='home-release' href={props.hrefs.changelog}>
              <span class='home-release-dot' aria-hidden='true'></span>
              <span class='home-release-label'>{props.copy.release}</span>
              <span class='home-release-version'>{props.meta.version}</span>
              <span class='home-release-arrow' aria-hidden='true'>
                →
              </span>
            </a>

            <h1 id='home-title'>
              <span>{props.copy.title}</span>{' '}
              <span class='home-title-accent'>{props.copy.titleAccent}</span>
            </h1>
            <p class='home-description'>{props.copy.description}</p>

            <div class='home-actions'>
              <a class='home-button home-button-primary' href={props.hrefs.start}>
                {props.copy.start}
                <span aria-hidden='true'>→</span>
              </a>
              <a class='home-button home-button-ghost' href={props.hrefs.docs}>
                {props.copy.docs}
              </a>
            </div>
            <a class='home-demo-jump' href='#home-live-demo'>
              {props.copy.demoJump}
            </a>

            <div
              class='home-command'
              role='group'
              aria-label={props.copy.commandLabel}
              aria-describedby='home-install-requirements'
            >
              <span class='home-command-prompt' aria-hidden='true'>
                $
              </span>
              <code id='home-install-command'>{props.meta.command}</code>
              <open-copy-button
                data-pagefind-ignore
                target='home-install-command'
                label={props.copy.copy}
                copied={props.copy.copied}
                announce={props.copy.copyAnnouncement}
                failed={props.copy.copyFailed}
                dismiss={props.copy.copyDismiss}
                accessible-name={props.copy.copyAria}
              ></open-copy-button>
            </div>
            <p id='home-install-requirements' class='mt-2 text-sm text-(--site-muted)'>
              {props.copy.commandRequirement}{' '}
              <a class='underline underline-offset-4' href={props.hrefs.start}>
                {props.copy.setupGuide}
              </a>
            </p>

            <div class='home-alpha' data-release-status>
              <p>
                {props.copy.alphaNote}
                <a href={props.hrefs.changelog}>{props.copy.changelog}</a>
                {props.copy.alphaMid}
                <a href={props.hrefs.releaseNotes}>{props.copy.releaseNotes}</a>
                {props.copy.alphaEnd}
              </p>
            </div>
          </div>

          <figure class='home-window max-sm:mt-5!'>
            <figcaption class='home-window-head'>
              <span class='home-window-file'>{props.copy.sourceFile}</span>
              <span class='home-window-stamp'>{props.copy.sourceStamp}</span>
            </figcaption>
            <div class='home-window-body'>
              <div class='home-demo home-region home-region-html' id='home-live-demo' tabindex='-1'>
                <div class='home-demo-head'>
                  <span class='home-demo-head-id'>
                    <span class='home-region-label home-region-label-html' aria-hidden='true'>
                      <span class='home-region-index'>01</span>
                      <span class='home-region-name'> HTML</span>
                    </span>
                    <span class='home-demo-label'>{props.copy.demoLabel}</span>
                    <span class='home-demo-state' role='status' data-pagefind-ignore>
                      <span class='home-demo-loading'>{props.copy.demoLoading}</span>
                      <span class='home-demo-live'>
                        <span class='home-demo-state-dot' aria-hidden='true'></span>
                        {props.copy.demoLive}
                      </span>
                    </span>
                  </span>
                  <span class='home-demo-note' data-pagefind-ignore>
                    <span class='home-demo-server'>{props.copy.demoNote}</span>
                    <span class='home-demo-loading'>{props.copy.demoRecovery}</span>
                  </span>
                </div>
                <div class='home-dsd home-region home-region-dsd'>
                  <div class='home-dsd-head'>
                    <span class='home-region-label home-region-label-dsd' aria-hidden='true'>
                      <span class='home-region-index'>02</span>
                      <span class='home-region-name'> DSD</span>
                    </span>
                    <span class='home-dsd-tag' aria-hidden='true'>
                      #shadow-root
                    </span>
                  </div>
                  <div class='home-hydrate home-region home-region-hydrate'>
                    <span class='home-region-label home-region-label-hydrate' aria-hidden='true'>
                      <span class='home-region-index'>03</span>
                      <span class='home-region-name'> {props.copy.regionHydrateName}</span>
                    </span>
                    <span class='home-counter-static'>
                      {props.copy.counterLabel}
                      {' 0'}
                    </span>
                    <open-counter
                      data-pagefind-ignore
                      label={props.copy.counterLabel}
                      reset={props.copy.counterReset}
                      increment={props.copy.counterAction}
                    ></open-counter>
                  </div>
                </div>
              </div>

              <div class='home-layers' role='group' aria-label={props.copy.layerTitle}>
                <p class='home-layer-hint'>
                  <span class='home-layer-hint-fine'>{props.copy.layerHint}</span>
                  <span class='home-layer-hint-touch' data-pagefind-ignore>
                    {props.copy.layerHintTouch}
                  </span>
                </p>
                <button
                  type='button'
                  class='home-layer home-layer-all'
                  data-layer='all'
                  aria-pressed='true'
                  tabindex='0'
                >
                  <span class='home-layer-name'>{props.copy.layerAll}</span>
                  <span class='home-layer-rule' aria-hidden='true'></span>
                  <span class='home-layer-reading'>{props.copy.layerAllReading}</span>
                  <span class='home-layer-chevron' aria-hidden='true'>
                    ›
                  </span>
                </button>
                <button
                  type='button'
                  class='home-layer'
                  data-layer='html'
                  aria-pressed='false'
                  tabindex='-1'
                >
                  <span class='home-layer-index' aria-hidden='true'>
                    01
                  </span>
                  <span class='home-layer-name'>{props.copy.layerHtmlName}</span>
                  <span class='home-layer-rule' aria-hidden='true'></span>
                  <span class='home-layer-reading'>{props.copy.layerHtml}</span>
                  <span class='home-layer-chevron' aria-hidden='true'>
                    ›
                  </span>
                </button>
                <button
                  type='button'
                  class='home-layer'
                  data-layer='dsd'
                  aria-pressed='false'
                  tabindex='-1'
                >
                  <span class='home-layer-index' aria-hidden='true'>
                    02
                  </span>
                  <span class='home-layer-name'>{props.copy.layerDsdName}</span>
                  <span class='home-layer-rule' aria-hidden='true'></span>
                  <span class='home-layer-reading'>{props.copy.layerDsd}</span>
                  <span class='home-layer-chevron' aria-hidden='true'>
                    ›
                  </span>
                </button>
                <button
                  type='button'
                  class='home-layer'
                  data-layer='hydrate'
                  aria-pressed='false'
                  tabindex='-1'
                >
                  <span class='home-layer-index' aria-hidden='true'>
                    03
                  </span>
                  <span class='home-layer-name'>{props.copy.layerHydrateName}</span>
                  <span class='home-layer-rule' aria-hidden='true'></span>
                  <span class='home-layer-reading'>
                    {props.meta.hydrationValue} {props.copy.layerHydrate}
                  </span>
                  <span class='home-layer-chevron' aria-hidden='true'>
                    ›
                  </span>
                </button>
                <open-layer-strip></open-layer-strip>
              </div>

              <div class='home-editor'>
                <div class='home-editor-bar'>
                  <span class='home-editor-label' id='home-source-label'>
                    {props.copy.sourceLabel}
                  </span>
                  <span class='home-editor-actions'>
                    <open-copy-button
                      data-pagefind-ignore
                      target='home-source-text'
                      label={props.copy.sourceCopy}
                      copied={props.copy.sourceCopied}
                      announce={props.copy.sourceAnnouncement}
                      failed={props.copy.sourceFailed}
                      dismiss={props.copy.copyDismiss}
                      accessible-name={props.copy.sourceCopyAria}
                    ></open-copy-button>
                  </span>
                </div>
                <div class='home-source' id='home-source-code'>
                  <div class='home-source-view' role='region' aria-labelledby='home-source-label'>
                    <div id='home-source-text' innerHTML={props.code} trustedHtml />
                    <span class='home-source-fade' aria-hidden='true'></span>
                  </div>
                  <div class='home-source-foot'>
                    <span class='home-source-cue' aria-hidden='true'>
                      {props.copy.sourceScroll}
                    </span>
                    <open-source-toggle
                      target='home-source-code'
                      label={props.meta.sourceCue}
                      hide-label={props.copy.sourceHide}
                    ></open-source-toggle>
                  </div>
                </div>
              </div>
            </div>
          </figure>

          <dl class='home-gloss'>
            <dt>
              <a class='home-gloss-link' href={props.hrefs.glossIsland}>
                {props.copy.glossIslandTerm}
              </a>
            </dt>
            <dd>{props.copy.glossIsland}</dd>
            <dt>
              <a class='home-gloss-link' href={props.hrefs.glossDsd}>
                {props.copy.glossDsdTerm}
              </a>
            </dt>
            <dd>{props.copy.glossDsd}</dd>
            <dt>
              <a class='home-gloss-link' href={props.hrefs.glossHydration}>
                {props.copy.glossHydrationTerm}
              </a>
            </dt>
            <dd>{props.copy.glossHydration}</dd>
          </dl>
        </div>
      </section>

      <section class='home-evidence' aria-labelledby='home-evidence-title'>
        <div class='home-width'>
          <h2 class='sr-only' id='home-evidence-title'>
            {props.copy.evidenceTitle}
          </h2>
          <div class='home-evidence-grid'>
            <div class='home-evidence-cell'>
              <span class='home-evidence-value'>{props.copy.evidenceJsValue}</span>
              <span class='home-evidence-label'>{props.copy.evidenceJsLabel}</span>
              <span class='home-evidence-note'>{props.copy.evidenceJsNote}</span>
            </div>
            <div class='home-evidence-cell'>
              <span class='home-evidence-value'>{props.meta.hydrationValue}</span>
              <span class='home-evidence-label'>{props.copy.evidenceHydrationLabel}</span>
              <span class='home-evidence-note'>{props.meta.hydrationNote}</span>
            </div>
            <div class='home-evidence-cell'>
              <span class='home-evidence-value'>{props.meta.labValue}</span>
              <span class='home-evidence-label'>{props.copy.evidenceLabLabel}</span>
              <span class='home-evidence-note'>{props.copy.evidenceLabNote}</span>
            </div>
            <a class='home-evidence-cell home-evidence-link' href={props.hrefs.comparison}>
              <span class='home-evidence-value'>
                <span class='home-evidence-link-label'>
                  {props.copy.evidenceComparisonLabel}
                  <span class='home-evidence-arrow' aria-hidden='true'>
                    →
                  </span>
                </span>
              </span>
              <span class='home-evidence-link-spacer' aria-hidden='true'></span>
              <span class='home-evidence-note'>{props.copy.evidenceComparisonNote}</span>
            </a>
          </div>
        </div>
      </section>

      <section class='home-features home-width' id='element' aria-labelledby='home-features-title'>
        <h2 id='home-features-title'>{props.copy.featuresTitle}</h2>
        <p class='home-section-description'>{props.copy.featuresDescription}</p>
        <ol class='home-steps' role='list'>
          {props.steps.map((step) => (
            <li key={step.href}>
              <p class='home-step-label'>{step.label}</p>
              <h3>{step.title}</h3>
              <p class='home-step-description'>{step.description}</p>
              <a class='home-text-link' href={step.href}>
                {step.link}
                <span aria-hidden='true'>→</span>
              </a>
            </li>
          ))}
        </ol>

        <div
          class='home-showcase'
          id='home-heterogeneous-demo'
          aria-labelledby='home-showcase-title'
        >
          <p class='home-step-label' id='home-showcase-title'>
            {props.copy.showcaseTitle}
          </p>
          <div class='home-showcase-grid'>
            <div class='home-showcase-card'>
              <span class='home-showcase-tag'>{props.copy.showcaseFormBadge}</span>
              <h3>{props.copy.showcaseFormTitle}</h3>
              <p class='home-step-description'>{props.copy.showcaseFormBody}</p>
              <open-quote-preview
                data-unit-price='29'
                data-currency='$'
                data-submitted-label={props.copy.showcaseFormSubmitted}
              >
                <form class='home-quote-form' method='get' action='#home-heterogeneous-demo'>
                  <label class='home-quote-field' for='home-quote-seats'>
                    <span>{props.copy.showcaseFormSeatsLabel}</span>
                    <input
                      id='home-quote-seats'
                      name='seats'
                      type='number'
                      min='1'
                      max='50'
                      value='3'
                      inputmode='numeric'
                    />
                  </label>
                  <span class='home-quote-unit'>{props.copy.showcaseFormUnitNote}</span>
                  <div class='home-quote-summary'>
                    <span class='home-quote-total-label'>{props.copy.showcaseFormTotalLabel}</span>
                    <output class='home-quote-total' data-quote-total for='home-quote-seats'>
                      $87
                    </output>
                  </div>
                  <button type='submit' class='home-quote-submit'>
                    {props.copy.showcaseFormSubmit}
                  </button>
                  <span class='home-quote-status' role='status' data-quote-status></span>
                </form>
              </open-quote-preview>
            </div>

            <div class='home-showcase-card'>
              <div class='home-showcase-wa-badge' innerHTML={props.waBadgeHtml} trustedHtml />
              <h3>{props.copy.showcaseWaTitle}</h3>
              <div class='home-showcase-wa-callout' innerHTML={props.waCalloutHtml} trustedHtml />
              <a class='home-text-link' href={props.hrefs.litInterop}>
                {props.copy.showcaseWaLink}
                <span aria-hidden='true'>→</span>
              </a>
            </div>
          </div>
        </div>
      </section>

      <section class='home-next' id='begin' aria-labelledby='home-next-title'>
        <div class='home-width home-next-grid'>
          <div class='home-next-intro'>
            <h2 id='home-next-title'>{props.copy.nextTitle}</h2>
            <p class='home-next-lede'>{props.copy.nextLede}</p>
          </div>
          <ul class='home-next-links' role='list'>
            <li>
              <a href={props.hrefs.start}>
                {props.copy.gettingStarted}
                <span aria-hidden='true'>→</span>
              </a>
            </li>
            <li>
              <a href={props.hrefs.reference}>
                {props.copy.reference}
                <span aria-hidden='true'>→</span>
              </a>
            </li>
            <li>
              <a href={props.hrefs.deployment}>
                {props.copy.deployment}
                <span aria-hidden='true'>→</span>
              </a>
            </li>
          </ul>
        </div>
      </section>
    </div>
  );
}

export const head = ({ locale }: PageProps) => {
  const resolved = contentLocale(locale ?? 'en');
  const copy = homeContent[resolved];
  return siteHead({
    route: '/',
    locale: resolved,
    title: copy.headTitle,
    description: copy.headDescription,
  });
};

function projectPageHomeProps({ locale }: { locale: string }) {
  const resolved = contentLocale(locale ?? 'en');
  const { headTitle: _headTitle, steps, ...copy } = homeContent[resolved];
  const hydrationValue = homeKilobytes(HOME_COUNTER_FIGURE.rawBytes);
  const sourceLineCount = (homeHeroCodeHtml.match(/class="line"/g) ?? []).length;
  const homeMetrics = perfBaseline.routes['/'];
  const labValue = `${(homeMetrics.lcpMs / 1000).toFixed(2)}s · ${homeMetrics.inpMs}ms`;
  return {
    copy,
    steps: steps.map((step) => ({ ...step, href: siteHref(step.href, resolved) })),
    code: trustedHtml(homeHeroCodeHtml),
    waBadgeHtml: renderWaBadge(copy.showcaseWaBadge, {
      variant: 'brand',
      appearance: 'filled-outlined',
      pill: true,
    }),
    waCalloutHtml: renderWaCallout(copy.showcaseWaCallout, {
      variant: 'brand',
      appearance: 'outlined',
      size: 'small',
    }),
    meta: {
      brand: BRAND,
      origin: SITE_ORIGIN,
      homeUrl: SITE_ORIGIN + siteHref('/', resolved),
      locale: resolved,
      version: OPENELEMENT_VERSION,
      command: installCommand,
      hydrationValue,
      hydrationNote: `${homeKilobytes(HOME_COUNTER_FIGURE.gzipBytes)} (${DOC_FIGURE_GZIP_COMMAND}) ${copy.evidenceHydrationNote}`,
      labValue,
      sourceCue: `${copy.sourceView} · ${sourceLineCount} ${resolved === 'zh' ? '行' : 'lines'}`,
    },
    hrefs: {
      glossIsland: siteHref('/guide/islands-and-ssr', resolved),
      glossDsd: siteHref('/architecture/dsd', resolved),
      glossHydration: siteHref('/guide/islands-and-ssr', resolved),
      comparison: siteHref('/architecture', resolved),
      litInterop: siteHref('/guide/lit-and-interop', resolved),
      start: siteHref('/guide/getting-started', resolved),
      docs: siteHref('/docs', resolved),
      reference: siteHref('/reference', resolved),
      deployment: siteHref('/guide/deployment', resolved),
      changelog: siteHref('/changelog', resolved),
      releaseNotes: `${REPOSITORY_URL}/releases`,
    },
  };
}

export default function PageHomeRoute({ locale }: PageProps) {
  const props = projectPageHomeProps({ locale });
  return <PageHome {...props} />;
}
