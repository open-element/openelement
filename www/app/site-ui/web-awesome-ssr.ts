/**
 * Server-side Web Awesome T2 DSD SSR helpers powered by `@openelement/router/lit`.
 *
 * Preloads the exact tree-shaken Web Awesome element definitions once at SSR
 * startup so synchronous `definePage({ props() })` functions can emit
 * Declarative Shadow DOM with zero FOUC / CLS and selective client hydration
 * via `www/app/islands/wa-*.ts`.
 */
import { trustedHtml, type TrustedHtml } from '@openelement/element/html';
import { createLitSsrAdapter } from '@openelement/router/lit';

const waSsr = createLitSsrAdapter({
  deferHydration: true,
  trimOuterMarkers: true,
  // All Web Awesome components externalize styles via `/wa-*.css`, so skip
  // per-render CSS compaction work.
  minifyStyles: false,
  requireDsd: true,
});

await waSsr.preload([
  () => import('@awesome.me/webawesome/dist/components/badge/badge.js'),
  () => import('@awesome.me/webawesome/dist/components/callout/callout.js'),
  () => import('@awesome.me/webawesome/dist/components/button/button.js'),
]);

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
