export interface ChangelogEntry {
  readonly version: string;
  readonly markdown: string;
}

/** Split the root CHANGELOG.md into version sections in authored order. */
export function parseChangelog(source: string): ChangelogEntry[] {
  const entries: { version: string; lines: string[] }[] = [];
  let current: { version: string; lines: string[] } | undefined;
  for (const line of source.split(/\r?\n/)) {
    const heading = /^##\s+(.+?)\s*$/.exec(line);
    if (heading !== null) {
      if (current !== undefined) entries.push(current);
      current = { version: heading[1]!, lines: [] };
      continue;
    }
    if (current !== undefined) current.lines.push(line);
  }
  if (current !== undefined) entries.push(current);
  return entries.map((entry) => ({
    version: entry.version,
    markdown: entry.lines.join('\n').trim(),
  }));
}
