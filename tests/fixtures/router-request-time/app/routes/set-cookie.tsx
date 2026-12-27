/**
 * /set-cookie — edge-case probe: an action that returns a raw `Response` with a
 * Set-Cookie header on the request-time entry.
 */
import '../components/page-set-cookie.tsx';

export const render = 'dynamic';
export const head = { title: 'request-time fixture — set-cookie' };

export function action(): Response {
  return new Response(null, {
    status: 303,
    headers: {
      location: '/ping',
      'set-cookie': 'spike=1; Path=/; HttpOnly; SameSite=Lax',
    },
  });
}

export default function SetCookieRoute() {
  return <set-cookie></set-cookie>;
}
