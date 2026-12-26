function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export interface FeedItem {
  title: string;
  link: string;
  description: string;
  date: string;
  tags?: readonly string[];
}

export interface FeedOptions {
  title: string;
  description: string;
  siteUrl: string;
  feedUrl: string;
  items: readonly FeedItem[];
}

/** Generate an RSS 2.0 XML document with Atom self-link for dated site posts. */
export function rssXml({ title, description, siteUrl, feedUrl, items }: FeedOptions): string {
  const entries = items
    .map((item) => {
      const pubDate = new Date(`${item.date}T00:00:00.000Z`).toUTCString();
      const categories = (item.tags ?? [])
        .map((tag) => `      <category>${escapeXml(tag)}</category>`)
        .join('\n');
      return [
        '    <item>',
        `      <title>${escapeXml(item.title)}</title>`,
        `      <link>${escapeXml(item.link)}</link>`,
        `      <guid isPermaLink="true">${escapeXml(item.link)}</guid>`,
        `      <pubDate>${escapeXml(pubDate)}</pubDate>`,
        `      <description>${escapeXml(item.description)}</description>`,
        ...(categories ? [categories] : []),
        '    </item>',
      ].join('\n');
    })
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    `    <title>${escapeXml(title)}</title>`,
    `    <link>${escapeXml(siteUrl)}</link>`,
    `    <atom:link href="${escapeXml(feedUrl)}" rel="self" type="application/rss+xml" />`,
    `    <description>${escapeXml(description)}</description>`,
    ...(entries ? [entries] : []),
    '  </channel>',
    '</rss>',
    '',
  ].join('\n');
}
