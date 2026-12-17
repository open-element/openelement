import type { TrustedHtml } from '@openelement/element/html';

export function Skip(p: { label: string }) {
  return (
    <a class='skip' href='#oros-content'>
      {p.label}
    </a>
  );
}

export function Header(p: { content: TrustedHtml; identity: string }) {
  return <header data-header={p.identity} innerHTML={p.content} trustedHtml />;
}

export function Brand(p: { title: string }) {
  return (
    <span class='oros-brand' title={p.title}>
      {p.title}
    </span>
  );
}

export function Languages(p: { label: string; content: TrustedHtml }) {
  return (
    <details class='oros-languages'>
      <summary>{p.label}</summary>
      <div innerHTML={p.content} trustedHtml />
    </details>
  );
}

export function Search(p: { label: string }) {
  return <pagefind-modal-trigger placeholder={p.label} />;
}

export function Modal() {
  return <pagefind-modal />;
}

export function Language(p: { lang: string; href: string; sections: string; label: string }) {
  return (
    <a lang={p.lang} href={p.href} hreflang={p.lang} data-sections={p.sections}>
      {p.label}
    </a>
  );
}

export function Layout(p: { labels: string; content: TrustedHtml }) {
  return <div class='oros-layout' data-labels={p.labels} innerHTML={p.content} trustedHtml />;
}

export function Chapters(p: {
  chapters: string;
  pages: { href: string; title: string; lang: string; current?: string }[];
}) {
  return (
    <details class='oros-pages' open>
      <summary>{p.chapters}</summary>
      <nav aria-label={p.chapters}>
        {p.pages.map((item) => (
          <a key={item.href} href={item.href} lang={item.lang} aria-current={item.current}>
            {item.title}
          </a>
        ))}
      </nav>
    </details>
  );
}

export function Article(p: { content: TrustedHtml; layout?: string }) {
  return (
    <main
      class={p.layout}
      id='oros-content'
      tabindex='-1'
      data-pagefind-body
      innerHTML={p.content}
      trustedHtml
    />
  );
}

export function Neighbors(p: {
  neighbors: string;
  adjacent: { href: string; title: string; lang: string; rel: string }[];
}) {
  return (
    <nav class='oros-neighbors' aria-label={p.neighbors}>
      {p.adjacent.map((item) => (
        <a key={item.href} href={item.href} lang={item.lang} rel={item.rel}>
          {item.title}
        </a>
      ))}
    </nav>
  );
}

export function Heading(p: { title: string }) {
  return <h1>{p.title}</h1>;
}

export function Caption(p: { label: string }) {
  return <figcaption data-pagefind-ignore>{p.label}</figcaption>;
}

export function Sample(p: { classes: string; content: TrustedHtml }) {
  return <figure class={p.classes} innerHTML={p.content} trustedHtml />;
}

export function Outline(p: {
  toc: string;
  outline: { id: string; href: string; level: number; label: string }[];
}) {
  return (
    <details class='oros-outline'>
      <summary>{p.toc}</summary>
      <nav aria-label={p.toc}>
        {p.outline.map((item) => (
          <a key={item.id} data-depth={item.level} href={item.href}>
            {item.label}
          </a>
        ))}
      </nav>
    </details>
  );
}

export function CopyButton(p: { label: string }) {
  return (
    <template data-copy>
      <button type='button' class='oros-copy' aria-label={p.label} title={p.label}>
        <span role='status' />
      </button>
    </template>
  );
}
