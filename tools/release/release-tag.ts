/** One release tag for both publication and starter qualification. */
export function releaseTag(version: string): string {
  return version.replace(/^1\.0\.0-(alpha\.\d+)$/u, '$1');
}
