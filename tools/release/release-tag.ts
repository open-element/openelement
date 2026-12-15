/** One release tag for both publication and starter qualification. */
export function releaseTag(version: string): string {
  return version.replace(/^1\.0\.0-(alpha\.\d+)$/u, '$1');
}

/** Keep a version's notes separate from all later changelog sections. */
export function releaseSections(changelog: string): { heading: string; notes: string }[] {
  return changelog
    .split(/^## /mu)
    .slice(1)
    .map((section) => {
      const [heading = '', ...body] = section.split('\n');
      return { heading: heading.replace(/\r$/u, ''), notes: body.join('\n').trim() };
    });
}
