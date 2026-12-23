// A plain WinterCG fetch handler: no Hono, no adapter.
export default (request, env) => {
  const { pathname } = new URL(request.url);
  if (pathname !== '/plain') return new Response('Plain not found', { status: 404 });
  return Response.json({ plain: true, method: request.method, marker: env?.MARKER ?? null });
};
