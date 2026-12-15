/** Transport failures common to GitHub and npm. Keep service messages with their callers. */
const NETWORK_MARKERS = [
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'ECONNREFUSED',
  'ECONNRESET',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'getaddrinfo',
  'socket hang up',
] as const;

export function isTransportFailure(message: string): boolean {
  return NETWORK_MARKERS.some((marker) => message.includes(marker));
}
