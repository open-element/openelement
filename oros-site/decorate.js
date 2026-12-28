// Trusted build-time HTML decorator. Oros generates the reading skeleton and
// Markdown without author classes, so this adds the Basecoat component classes
// and Tailwind utilities for the generated markup: Basecoat buttons for the
// home CTAs, Basecoat cards (flattened to the old columns) for the features,
// Basecoat tables, and the utility classes for the Oros shell. Only prose and
// the few pseudo-element hooks stay in docs-prose.css.

const HOME =
  'oros-home mx-auto grid max-w-none grid-cols-[minmax(0,5fr)_minmax(0,4fr)] grid-rows-[1fr_auto_auto_1fr_auto] items-center gap-x-[clamp(1.25rem,4vw,6rem)] border-0 px-[clamp(1.5rem,5vw,8rem)] py-16 max-[60rem]:gap-x-5 max-[60rem]:px-6 max-[50rem]:py-10 max-[48rem]:block max-[48rem]:pt-5 max-[48rem]:text-center';
const HOME_P1 =
  'col-start-1 row-start-2 mt-5 mb-0 max-w-2xl text-2xl leading-relaxed text-balance max-[60rem]:text-xl max-[48rem]:mx-auto max-[48rem]:max-w-md';
const HOME_P2 =
  'col-start-1 row-start-3 mt-8 mb-0 flex flex-wrap items-center gap-6 max-[48rem]:mt-6 max-[48rem]:justify-center max-[48rem]:gap-x-4 max-[48rem]:gap-y-1';
const HOME_P3 =
  'col-start-1 row-start-4 mt-4 mb-0 self-start text-sm leading-5 text-muted-foreground';
const HOME_UL =
  'col-span-full row-start-5 mt-16 mb-4 grid list-none grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] gap-12 border-t border-border p-0 pt-10 max-[60rem]:gap-6 max-[48rem]:mt-10 max-[48rem]:pt-8 max-[48rem]:text-start';
const HOME_LI =
  'card group m-0 flex flex-col gap-3 rounded-none bg-transparent p-0 text-base leading-relaxed text-muted-foreground ring-0 [&>p]:m-0 [&>p:last-child]:mt-auto [&_strong]:text-xl [&_strong]:leading-7 [&_strong]:font-bold [&_strong]:text-foreground [&_a]:inline-flex [&_a]:min-h-11 [&_a]:items-center [&_a]:font-medium';
const HOME_H1 =
  'col-start-1 row-start-1 m-0 self-end border-0 p-0 text-[clamp(3.75rem,7vw,8rem)] leading-none font-bold tracking-[-0.05em] text-foreground';

const HEADER =
  'sticky top-0 z-20 flex h-16 items-center gap-1 border-b border-border bg-muted px-[clamp(1rem,5vw,8rem)] max-[899px]:px-4 max-[480px]:gap-0.5 max-[480px]:px-1.5 max-[399px]:gap-px';
const LAYOUT =
  'oros-layout grid items-start grid-cols-[var(--rail)_minmax(0,1fr)_clamp(16rem,18vw,22rem)] max-[70rem]:grid-cols-[var(--rail)_minmax(0,1fr)] max-[50rem]:block';
const PAGES =
  'oros-pages sticky top-16 col-start-1 row-start-1 h-[calc(100dvh-4rem)] max-h-[calc(100dvh-4rem)] overflow-auto border-e border-border p-6 text-sm leading-5 max-[70rem]:row-span-3 max-[50rem]:static max-[50rem]:h-auto max-[50rem]:min-h-0 max-[50rem]:max-h-none max-[50rem]:border-0 max-[50rem]:border-b max-[50rem]:px-4 max-[50rem]:py-0';
const OUTLINE =
  'oros-outline sticky top-16 col-start-3 row-start-1 max-h-[calc(100dvh-4rem)] overflow-auto py-6 pe-6 ps-7 text-sm leading-5 max-[70rem]:static max-[70rem]:col-start-2 max-[70rem]:row-start-1 max-[70rem]:max-h-none max-[70rem]:border-b max-[70rem]:border-border max-[70rem]:px-[var(--gutter)] max-[70rem]:py-2 max-[50rem]:px-4 max-[50rem]:py-0';
const SUMMARY =
  'list-item list-none text-base leading-10 font-semibold text-foreground max-[70rem]:truncate max-[50rem]:text-sm [&::-webkit-details-marker]:hidden';
const NAV = 'mt-1 grid gap-1 max-[50rem]:pb-3';
const PAGE_LINK =
  'flex items-center rounded-md px-3 py-2 leading-[1.3125rem] text-muted-foreground no-underline hover:bg-accent hover:text-accent-foreground aria-[current=page]:bg-primary aria-[current=page]:font-semibold aria-[current=page]:text-primary-foreground aria-[current=page]:hover:bg-primary aria-[current=page]:hover:text-primary-foreground';
const OUTLINE_LINK =
  'flex items-center rounded-md px-2 py-1 leading-[1.3125rem] text-muted-foreground no-underline hover:bg-accent hover:text-accent-foreground aria-[current=location]:font-semibold aria-[current=location]:text-accent-foreground';
const DOC_MAIN =
  'col-start-2 row-start-1 min-w-0 border-e border-border px-[var(--gutter)] pt-10 max-[70rem]:col-start-2 max-[70rem]:row-start-2 max-[70rem]:border-e-0 max-[70rem]:pt-7 max-[50rem]:px-4 max-[50rem]:pt-7';
const NEIGHBORS =
  'col-start-2 row-start-2 mx-[var(--gutter)] mt-11 mb-20 flex gap-4 text-base leading-relaxed max-[70rem]:row-start-3 max-[50rem]:mx-4';
const NEIGHBOR_LINK =
  'flex min-h-11 items-center gap-2 text-accent-foreground no-underline hover:underline';

function decorateHome(html) {
  const cta =
    /(<p>)(<a href="[^"]+">[^<]*<\/a>\s*<a href="[^"]+">[^<]*<\/a>)(<\/p>)(\s*<p>)([^<]*)(<\/p>)/;
  if (!cta.test(html)) return html;
  return html
    .replace(/(<ul[^>]*>)([\s\S]*?)(<\/ul>)/, (_, open, list, close) => {
      return `<ul class="${HOME_UL}">` + list.replace(/<li>/g, `<li class="${HOME_LI}">`) + close;
    })
    .replace(cta, (_, open, links, p2Close, gap, p3, p3Close) => {
      let index = 0;
      const buttons = links.replace(/<a /g, () => {
        index += 1;
        return index === 1
          ? '<a class="btn h-12 rounded-full border-0 px-6 text-base leading-relaxed font-semibold no-underline hover:no-underline" '
          : '<a class="btn h-12 rounded-none border-0 px-0 text-base leading-relaxed font-semibold text-accent-foreground no-underline hover:underline" data-variant="link" ';
      });
      return (
        `<p class="${HOME_P2}">` +
        buttons +
        p2Close +
        gap.replace('<p>', `<p class="${HOME_P3}">`) +
        p3 +
        p3Close
      );
    })
    .replace(/(<\/h1>\s*)<p>/, `$1<p class="${HOME_P1}">`)
    .replace(/<h1([^>]*)>/, `<h1$1 class="${HOME_H1}">`)
    .replace(/<main([^>]*)class="oros-home"([^>]*)>/, `<main$1class="${HOME}"$2>`);
}

export function decorateHtml(html) {
  const home = /class="oros-home([ "])/.test(html);

  html = html.replace(/<header data-header="([^"]*)">/, (_, id) => {
    return `<header data-header="${id}" class="${HEADER}">`;
  });

  if (home) {
    html = html.replace(/class="oros-layout"/, 'class="oros-layout block"');
    html = decorateHome(html);
  } else {
    html = html.replace(/class="oros-layout"/, `class="${LAYOUT}"`);
    html = html.replace(
      /<details class="oros-pages" open(?:="")?>/,
      `<details class="${PAGES}" open>`,
    );
    html = html.replace(/<details class="oros-outline">/, `<details class="${OUTLINE}">`);
    html = html.replace(
      /(<details class="[^"]*oros-(?:pages|outline)[^"]*"[\s\S]*?<\/details>)/g,
      (block) => {
        const isOutline = /oros-outline/.test(block.split('\n')[0]);
        return block
          .replace(/<summary>/, `<summary class="${SUMMARY}">`)
          .replace(/<nav aria-label="([^"]*)">/, `<nav aria-label="$1" class="${NAV}">`)
          .replace(/<a\s+([^>]*)>/g, (m, attrs) => {
            const href = /href="([^"]*)"/.exec(attrs)?.[1] ?? '';
            if (isOutline || href.startsWith('#')) {
              const depth = /data-depth="3"/.test(attrs) ? ' ps-6' : '';
              return `<a ${attrs} class="${OUTLINE_LINK}${depth}">`;
            }
            const gap =
              href.endsWith('/deploy.html') || href.endsWith('/reference.html') ? ' mt-4' : '';
            return `<a ${attrs} class="${PAGE_LINK}${gap}">`;
          });
      },
    );
    html = html.replace(
      /<main id="oros-content" tabindex="-1" data-pagefind-body="">/,
      `<main id="oros-content" tabindex="-1" data-pagefind-body="" class="${DOC_MAIN}">`,
    );
    html = html.replace(
      /<nav class="oros-neighbors" aria-label="([^"]*)">/,
      `<nav class="oros-neighbors ${NEIGHBORS}" aria-label="$1">`,
    );
  }

  // Adjacent-page links: Basecoat/Tailwind classes; arrows stay in CSS.
  html = html.replace(/(<nav class="[^"]*oros-neighbors[^"]*"[\s\S]*?<\/nav>)/, (block) =>
    block.replace(/<a\s+([^>]*)>/g, (m, attrs) => {
      const next = /rel="next"/.test(attrs) ? ' ms-auto' : '';
      return `<a ${attrs} class="${NEIGHBOR_LINK}${next}">`;
    }),
  );

  // Docs: Markdown tables -> Basecoat table inside a scrollable container.
  html = html.replace(/<table([^>]*)>([\s\S]*?)<\/table>/g, (_, attrs, body) => {
    const label = /aria-label="([^"]*)"/.exec(attrs)?.[1];
    const tableAttrs = attrs.replace(/\s(?:tabindex|role|aria-label)="[^"]*"/g, '');
    const wrapper = [
      'class="table-container"',
      'tabindex="0"',
      'role="region"',
      label ? `aria-label="${label}"` : '',
    ]
      .filter(Boolean)
      .join(' ');
    return `<div ${wrapper}><table class="table"${tableAttrs}>${body}</table></div>`;
  });

  return html;
}
