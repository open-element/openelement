/**
 * /boom — error-channel parity fixture: the loader always throws, so GET and
 * POST both answer status 500 through the generated entry's failure channel.
 */
import { fail, type OpenElementActionFailure } from '@openelement/router';
import '../components/page-boom.tsx';

export const render = 'dynamic';
export const head = { title: 'request-time fixture — boom' };

export function loader(): never {
  throw new Error('boom-loader');
}

// Beta 3: a page exports `action` OR `actions` (OE-ROUTE-002); the bare
// POST handler is `actions.default`, named actions keep their `?/name`.
export const actions = {
  default(): OpenElementActionFailure<{ note: string }> {
    return fail(422, { note: 'validated' });
  },
  explode(): never {
    throw new Error('boom-action');
  },
};

export default function BoomRoute() {
  return (
    <boom-page boomNormal={1} boomLoader={0} boomAction={0}></boom-page>
  );
}
