import { join } from 'node:path';
import { indexSite } from '@openelement/oros/generator';

console.log('Pagefind', await indexSite(join(import.meta.dirname, 'dist')));
