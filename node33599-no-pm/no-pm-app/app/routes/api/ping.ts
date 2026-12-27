export default function ping() {
  return Response.json({
    pong: true,
    framework: 'openElement',
    route: '/api/ping',
  });
}
