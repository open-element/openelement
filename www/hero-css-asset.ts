import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('./public/assets/oe-hero-island.css', import.meta.url), 'utf8');
const digest = createHash('sha256').update(source).digest('hex').slice(0, 10);

/** Exact source of the hero island's thin shadow stylesheet. */
export const HERO_CSS = source;
/** Content-addressed path relative to the web root. */
export const HERO_CSS_FILE = `assets/oe-hero-island.${digest}.css`;
/** Root-relative immutable URL of the hero island's shadow stylesheet. */
export const HERO_CSS_URL = '/' + HERO_CSS_FILE;
