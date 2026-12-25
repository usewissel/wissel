/**
 * Where an IP address leads: to the public internet, `public`; to the user's own computer, `loopback`; or to the
 * local network or anywhere else the public internet does not reach, `local`.
 */
export type AddressScope = 'public' | 'loopback' | 'local';

/** A block of addresses: its first address, as bytes, and the length of its prefix in bits. */
interface Block {
  bytes: number[];
  length: number;
}

const IPV4_PART = /^(?:0|[1-9]\d{0,2})$/;
const IPV6_GROUP = /^[0-9a-f]{1,4}$/i;

const IPV4_LOOPBACK = blocks('127.0.0.0/8');

/** The blocks inside `IPV4_LOCAL` that IANA's special-purpose registry marks as globally reachable. */
const IPV4_PUBLIC_EXCEPTIONS = blocks('192.0.0.9/32', '192.0.0.10/32');

/**
 * The IPv4 blocks the public internet does not reach: those IANA's special-purpose registry marks as not globally
 * reachable, multicast and the reserved block, the limited broadcast address included. 198.18.0.0/15, set aside for
 * benchmarking, is left out and counts as public: VPN clients in fake-ip mode answer names with addresses from it.
 */
const IPV4_LOCAL = blocks(
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.168.0.0/16',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/4',
  '240.0.0.0/4'
);

const IPV6_LOOPBACK = blocks('::1/128');

/** The IPv6 blocks that carry an IPv4 address, each with the offset of its bytes: IPv4-mapped, NAT64 and 6to4. */
const IPV6_WITH_IPV4: [Block, number][] = [
  [block('::ffff:0:0/96'), 12],
  [block('64:ff9b::/96'), 12],
  [block('2002::/16'), 2],
];

/** Global unicast: every other IPv6 address outside it is reserved, local or multicast. */
const IPV6_GLOBAL_UNICAST = block('2000::/3');

/** The blocks inside `IPV6_LOCAL` that IANA's special-purpose registry marks as globally reachable. */
const IPV6_PUBLIC_EXCEPTIONS = blocks(
  '2001:1::1/128',
  '2001:1::2/128',
  '2001:1::3/128',
  '2001:3::/32',
  '2001:4:112::/48',
  '2001:20::/28',
  '2001:30::/28'
);

/** The blocks of global unicast that IANA's special-purpose registry marks as not globally reachable. */
const IPV6_LOCAL = blocks('2001::/23', '2001:db8::/32', '3fff::/20');

/**
 * Where `address` leads, or `undefined` if it is not an IP address. An IPv4 address is in dotted decimal without
 * leading zeros, an IPv6 address in brackets or without, as `URL` writes a host name and a resolver an address. An
 * IPv6 address that carries an IPv4 address, IPv4-mapped (`::ffff:0:0/96`), NAT64 (`64:ff9b::/96`) or 6to4
 * (`2002::/16`), leads where the IPv4 address does.
 */
export function addressScope(address: string): AddressScope | undefined {
  const bytes = addressBytes(address);

  return bytes === undefined ? undefined : scopeOf(bytes);
}

/** Whether `address` is an IP address on the public internet, written as `addressScope` takes it. */
export function isPublicAddress(address: string): boolean {
  return addressScope(address) === 'public';
}

/** Whether `a` and `b` are the same IP address, however each is written; `false` if either is not one. */
export function sameAddress(a: string, b: string): boolean {
  const first = addressBytes(a);
  const second = addressBytes(b);

  return (
    first !== undefined &&
    second !== undefined &&
    first.length === second.length &&
    first.every((byte, index) => byte === second[index])
  );
}

function scopeOf(bytes: number[]): AddressScope {
  return bytes.length === 4 ? ipv4Scope(bytes) : ipv6Scope(bytes);
}

function ipv4Scope(bytes: number[]): AddressScope {
  if (inAny(IPV4_LOOPBACK, bytes)) {
    return 'loopback';
  }

  if (inAny(IPV4_PUBLIC_EXCEPTIONS, bytes)) {
    return 'public';
  }

  return inAny(IPV4_LOCAL, bytes) ? 'local' : 'public';
}

function ipv6Scope(bytes: number[]): AddressScope {
  if (inAny(IPV6_LOOPBACK, bytes)) {
    return 'loopback';
  }

  for (const [carrier, offset] of IPV6_WITH_IPV4) {
    if (contains(carrier, bytes)) {
      return ipv4Scope(bytes.slice(offset, offset + 4));
    }
  }

  if (!contains(IPV6_GLOBAL_UNICAST, bytes)) {
    return 'local';
  }

  return inAny(IPV6_LOCAL, bytes) && !inAny(IPV6_PUBLIC_EXCEPTIONS, bytes) ? 'local' : 'public';
}

function inAny(list: readonly Block[], bytes: number[]): boolean {
  return list.some((entry) => contains(entry, bytes));
}

function contains({ bytes: first, length }: Block, bytes: number[]): boolean {
  if (first.length !== bytes.length) {
    return false;
  }

  for (let index = 0; index * 8 < length; index += 1) {
    const scale = 2 ** (8 - Math.min(8, length - index * 8));

    if (Math.floor(bytes[index] / scale) !== Math.floor(first[index] / scale)) {
      return false;
    }
  }

  return true;
}

/** The bytes of `address`, 4 for IPv4 and 16 for IPv6, or `undefined` if it is not an IP address. */
function addressBytes(address: string): number[] | undefined {
  if (address.startsWith('[') && address.endsWith(']')) {
    return ipv6Bytes(address.slice(1, -1));
  }

  return address.includes(':') ? ipv6Bytes(address) : ipv4Bytes(address);
}

function ipv4Bytes(text: string): number[] | undefined {
  const parts = text.split('.');

  if (parts.length !== 4 || !parts.every((part) => IPV4_PART.test(part) && Number(part) <= 255)) {
    return undefined;
  }

  return parts.map(Number);
}

function ipv6Bytes(text: string): number[] | undefined {
  const halves = text.split('::');

  if (halves.length > 2) {
    return undefined;
  }

  const [head, tail = ''] = halves;
  const compressed = halves.length === 2;
  const headGroups = groupsOf(head, !compressed);
  const tailGroups = compressed ? groupsOf(tail, true) : [];

  if (headGroups === undefined || tailGroups === undefined) {
    return undefined;
  }

  const missing = 8 - headGroups.length - tailGroups.length;

  if (compressed ? missing < 1 : missing !== 0) {
    return undefined;
  }

  const groups = [...headGroups, ...new Array<number>(missing).fill(0), ...tailGroups];

  return groups.flatMap((group) => [Math.floor(group / 256), group % 256]);
}

/**
 * The 16-bit groups of `part`, a run of an IPv6 address between its ends and `::`; at the end of the address (`last`),
 * a dotted IPv4 address counts as two groups. `undefined` if `part` is not such a run.
 */
function groupsOf(part: string, last: boolean): number[] | undefined {
  if (part === '') {
    return [];
  }

  const pieces = part.split(':');
  const groups: number[] = [];

  for (const [index, piece] of pieces.entries()) {
    const ipv4 = last && index === pieces.length - 1 && piece.includes('.') ? ipv4Bytes(piece) : undefined;

    if (ipv4 !== undefined) {
      groups.push(ipv4[0] * 256 + ipv4[1], ipv4[2] * 256 + ipv4[3]);
    } else if (IPV6_GROUP.test(piece)) {
      groups.push(Number.parseInt(piece, 16));
    } else {
      return undefined;
    }
  }

  return groups;
}

function blocks(...cidrs: string[]): Block[] {
  return cidrs.map(block);
}

function block(cidr: string): Block {
  const [address, length] = cidr.split('/');
  const bytes = addressBytes(address);

  if (bytes === undefined || length === undefined) {
    throw new Error(`${cidr} is not a block of addresses`);
  }

  return { bytes, length: Number(length) };
}
