function acceptsIdentity(req) {
  // workerd normalizes Accept-Encoding before calling the Worker.
  const header = req.cf?.clientAcceptEncoding ?? req.headers.get('accept-encoding') ?? '';
  let wildcard = true;
  for (const item of header.toLowerCase().split(',')) {
    const [coding, weight] = item.trim().split(/\s*;\s*/);
    const allowed = !/^q=0(?:\.0{0,3})?$/.test(weight);
    if (coding === 'identity') return allowed;
    if (coding === '*') wildcard = allowed;
  }
  return wildcard;
}

export function streamEncoding(req, response) {
  // Local workerd otherwise buffers these small HTML chunks during compression.
  if (response.ok && new URL(req.url).pathname.startsWith('/stream/')) {
    response.headers.append('vary', 'Accept-Encoding');
    if (acceptsIdentity(req)) response.headers.set('content-encoding', 'identity');
  }
  return response;
}
