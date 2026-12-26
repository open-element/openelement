/**
 * Server-side Web Awesome T2 DSD SSR helpers powered by `@openelement/router/lit`.
 *
 * Preloads the exact tree-shaken Web Awesome element definitions once at SSR
 * startup so synchronous `definePage({ props() })` functions can emit
 * Declarative Shadow DOM with zero FOUC / CLS and selective client hydration
 * via `www/app/islands/wa-*.ts`.
 */
import { trustedHtml, type TrustedHtml } from '@openelement/element/html';
import type { OrosIslandDefinition } from '@openelement/oros/islands';
import { createLitSsrAdapter } from '@openelement/router/lit';

export const WEB_AWESOME_TAGS = ['wa-badge', 'wa-callout', 'wa-button'] as const;

const waSsr = createLitSsrAdapter({
  deferHydration: true,
  trimOuterMarkers: true,
  minifyStyles: true,
  requireDsd: true,
});

await waSsr.preload([
  () => import('@awesome.me/webawesome/dist/components/badge/badge.js'),
  () => import('@awesome.me/webawesome/dist/components/callout/callout.js'),
  () => import('@awesome.me/webawesome/dist/components/button/button.js'),
]);

/**
 * Extract minified Declarative Shadow DOM stylesheets for every preloaded
 * Web Awesome component once at content-generation time (single source of truth
 * shared with `www/tools/site-content-data.ts`).
 */
export function extractWebAwesomeStyles(): Map<string, string> {
  const styles = new Map<string, string>();
  for (const tag of WEB_AWESOME_TAGS) {
    let extractedCss = '';
    waSsr.renderElementSync(tag, {}, '', {
      externalStyleHref(css) {
        extractedCss = css;
        return `/${tag}.css`;
      },
    });
    if (!extractedCss) {
      throw new Error(`web-awesome-ssr: expected DSD CSS for <${tag}>`);
    }
    styles.set(tag, extractedCss);
  }
  return styles;
}

/** Oros 0.2.0 heterogeneous island definitions for Web Awesome T2 DSD SSR inside docs. */
export const webAwesomeOrosIslands: readonly OrosIslandDefinition[] = [
  {
    tag: 'wa-badge',
    stylesheet: '/wa-badge.css',
    render: (attrs, innerHtml) =>
      waSsr.renderElementSync('wa-badge', attrs, innerHtml, {
        deferHydration: false,
        externalStyleHref: () => '/wa-badge.css',
      }).html,
  },
  {
    tag: 'wa-callout',
    stylesheet: '/wa-callout.css',
    render: (attrs, innerHtml) =>
      waSsr.renderElementSync('wa-callout', attrs, innerHtml, {
        deferHydration: false,
        externalStyleHref: () => '/wa-callout.css',
      }).html,
  },
];

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export type WaVariant = 'brand' | 'neutral' | 'success' | 'warning' | 'danger';
export type WaAppearance = 'accent' | 'filled' | 'outlined' | 'filled-outlined' | 'plain';

/** Render a Web Awesome `<wa-badge>` via T2 Declarative Shadow DOM SSR (linked CSS, zero inline `<style>`). */
export function renderWaBadge(
  label: string,
  options: {
    variant?: WaVariant;
    appearance?: WaAppearance;
    pill?: boolean;
    className?: string;
  } = {},
): TrustedHtml {
  return trustedHtml(
    waSsr.renderElementSync(
      'wa-badge',
      {
        variant: options.variant ?? 'neutral',
        appearance: options.appearance ?? 'filled-outlined',
        ...(options.pill ? { pill: true } : {}),
        ...(options.className ? { class: options.className } : {}),
      },
      escapeHtml(label),
      // Static display badge: T2 DSD SSR delivers complete styled Shadow DOM with zero client JS.
      { deferHydration: false, externalStyleHref: () => '/wa-badge.css' },
    ).html,
  );
}

/** Render a Web Awesome `<wa-callout>` via T2 Declarative Shadow DOM SSR (linked CSS, zero inline `<style>`). */
export function renderWaCallout(
  innerHtml: string,
  options: {
    variant?: WaVariant;
    appearance?: WaAppearance;
    size?: 'small' | 'medium' | 'large';
    className?: string;
  } = {},
): TrustedHtml {
  return trustedHtml(
    waSsr.renderElementSync(
      'wa-callout',
      {
        variant: options.variant ?? 'neutral',
        appearance: options.appearance ?? 'outlined',
        size: options.size ?? 'small',
        ...(options.className ? { class: options.className } : {}),
      },
      innerHtml,
      // Static display callout: T2 DSD SSR delivers complete styled Shadow DOM with zero client JS.
      { deferHydration: false, externalStyleHref: () => '/wa-callout.css' },
    ).html,
  );
}

/** Render a Web Awesome `<wa-button>` link or button via T2 Declarative Shadow DOM SSR (linked CSS, zero inline `<style>`). */
export function renderWaButton(
  label: string,
  options: {
    href?: string;
    variant?: WaVariant;
    appearance?: WaAppearance;
    size?: 'small' | 'medium' | 'large';
    className?: string;
  } = {},
): TrustedHtml {
  return trustedHtml(
    waSsr.renderElementSync(
      'wa-button',
      {
        ...(options.href ? { href: options.href } : {}),
        variant: options.variant ?? 'neutral',
        appearance: options.appearance ?? 'outlined',
        size: options.size ?? 'small',
        ...(options.className ? { class: options.className } : {}),
      },
      escapeHtml(label),
      { externalStyleHref: () => '/wa-button.css' },
    ).html,
  );
}
