import { isIP } from 'node:net';

/**
 * The internet connection a request came from, as a block of addresses. Not the exact address: providers
 * move one connection between nearby addresses within minutes, and give phones on one hotspot different
 * ones. With IPv6 each device has its own address, but devices on one network share the first half.
 * Vercel sets x-real-ip itself, so a phone cannot choose it.
 */
export function networkOf(request: Request): string | null {
  const address = (request.headers.get('x-real-ip') ?? '').trim().replace(/^::ffff:/i, '');
  if (isIP(address) === 4) {
    const [a, b, c] = address.split('.').map(Number);
    const first = c - (c % 16);
    return `${a}.${b}.${first}.0 to ${a}.${b}.${first + 15}.255`;
  }
  if (isIP(address) !== 6) return null;
  const [start, end] = address.toLowerCase().split('::');
  const head = start ? start.split(':') : [];
  const tail = end ? end.split(':') : [];
  const groups = end === undefined ? head : [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail];
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}
