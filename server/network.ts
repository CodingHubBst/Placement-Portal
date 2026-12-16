import { isIP } from 'node:net';

/**
 * The internet connection a request came from. Everyone on one Wi-Fi shares the same public
 * IPv4 address; with IPv6 each device has its own, but they share the first half.
 * Vercel sets x-real-ip itself, so a phone cannot choose it.
 */
export function networkOf(request: Request): string | null {
  const address = (request.headers.get('x-real-ip') ?? '').trim().replace(/^::ffff:/i, '');
  if (isIP(address) === 4) return address;
  if (isIP(address) !== 6) return null;
  const [start, end] = address.toLowerCase().split('::');
  const head = start ? start.split(':') : [];
  const tail = end ? end.split(':') : [];
  const groups = end === undefined ? head : [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail];
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}
