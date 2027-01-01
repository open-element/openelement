import releases from './content/releases.json';
import oros from '../oros/package.json';

export interface ReleasesCatalog {
  readonly verifiedAt: string;
  readonly latest: string;
  readonly packages: Readonly<Record<string, Readonly<Record<string, string | null>>>>;
}

export const RELEASES = releases as ReleasesCatalog;
/** The display version derived from `www/content/releases.json`. */
export const SITE_RELEASE = RELEASES.latest;
/** The independently released content pipeline version from its package manifest. */
export const OROS_RELEASE = oros.version;
