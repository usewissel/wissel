import { describe, expect, it } from 'vitest';

import { addressScope, isPublicAddress, sameAddress } from './addresses.js';

describe('addressScope', () => {
  it.each([
    '8.8.8.8',
    '1.1.1.1',
    '100.63.255.255',
    '100.128.0.0',
    '172.15.255.255',
    '172.32.0.0',
    '192.0.0.9',
    '223.255.255.255',
  ])('takes the IPv4 address %j for public', (address) => {
    expect(addressScope(address)).toBe('public');
  });

  it.each(['127.0.0.1', '127.255.255.254'])('takes the IPv4 address %j for loopback', (address) => {
    expect(addressScope(address)).toBe('loopback');
  });

  it.each([
    '0.0.0.0',
    '10.0.0.1',
    '100.64.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '172.31.255.255',
    '192.0.0.1',
    '192.0.2.1',
    '192.168.1.1',
    '198.51.100.1',
    '203.0.113.1',
    '224.0.0.251',
    '239.255.255.250',
    '240.0.0.1',
    '255.255.255.255',
  ])('takes the IPv4 address %j for local', (address) => {
    expect(addressScope(address)).toBe('local');
  });

  it('takes 198.18.0.0/15 for public, as VPN clients in fake-ip mode answer names with it', () => {
    expect(addressScope('198.18.0.0')).toBe('public');
    expect(addressScope('198.18.0.5')).toBe('public');
    expect(addressScope('198.19.255.255')).toBe('public');
  });

  it.each([
    '2606:4700::1111',
    '2001:4860:4860::8888',
    '[2a00:1450:4001::200e]',
    '2001:1::1',
    '2001:3::1',
    '2001:20::1',
  ])('takes the IPv6 address %j for public', (address) => {
    expect(addressScope(address)).toBe('public');
  });

  it.each(['::1', '[::1]', '0:0:0:0:0:0:0:1'])('takes the IPv6 address %j for loopback', (address) => {
    expect(addressScope(address)).toBe('loopback');
  });

  it.each([
    '::',
    'fe80::1',
    'fc00::1',
    'fd12:3456::1',
    'fec0::1',
    'ff02::fb',
    '100::1',
    '64:ff9b:1::1',
    '5f00::1',
    '2001::1',
    '2001:2::1',
    '2001:db8::1',
    '3fff::1',
  ])('takes the IPv6 address %j for local', (address) => {
    expect(addressScope(address)).toBe('local');
  });

  it.each([
    ['::ffff:127.0.0.1', 'loopback'],
    ['::ffff:7f00:1', 'loopback'],
    ['::ffff:192.168.1.1', 'local'],
    ['::ffff:8.8.8.8', 'public'],
    ['64:ff9b::a00:1', 'local'],
    ['64:ff9b::808:808', 'public'],
    ['2002:c0a8:101::1', 'local'],
    ['2002:7f00:1::1', 'loopback'],
    ['2002:808:808::1', 'public'],
  ])('takes %j where the IPv4 address it carries leads: %s', (address, scope) => {
    expect(addressScope(address)).toBe(scope);
  });

  it('takes IPv6 in any case', () => {
    expect(addressScope('FE80::1')).toBe('local');
  });

  it.each([
    '',
    'example.com',
    'localhost',
    '1.2.3',
    '1.2.3.4.5',
    '256.1.1.1',
    '01.2.3.4',
    '1.2.3.04',
    '[1.2.3.4]',
    '::1%en0',
    '[::1',
    ':::',
    ':1',
    '1:',
    '1::2::3',
    '12345::',
    'g::1',
    '1:2:3:4:5:6:7:8:9',
    '1:2:3:4:5:6:7::8',
    '::ffff:1.2.3',
    '1.2.3.4::',
    '[]',
  ])('takes %j for no IP address', (address) => {
    expect(addressScope(address)).toBeUndefined();
    expect(isPublicAddress(address)).toBe(false);
  });
});

describe('isPublicAddress', () => {
  it('tells a public address from the others', () => {
    expect(isPublicAddress('8.8.8.8')).toBe(true);
    expect(isPublicAddress('127.0.0.1')).toBe(false);
    expect(isPublicAddress('192.168.1.1')).toBe(false);
  });
});

describe('sameAddress', () => {
  it('compares addresses however they are written', () => {
    expect(sameAddress('[::1]', '::1')).toBe(true);
    expect(sameAddress('::1', '0:0:0:0:0:0:0:1')).toBe(true);
    expect(sameAddress('::ffff:7f00:1', '::ffff:127.0.0.1')).toBe(true);
    expect(sameAddress('192.168.1.10', '192.168.1.10')).toBe(true);
  });

  it('tells different addresses apart, an IPv4 address and its IPv4-mapped form included', () => {
    expect(sameAddress('192.168.1.10', '192.168.1.11')).toBe(false);
    expect(sameAddress('127.0.0.1', '::ffff:127.0.0.1')).toBe(false);
  });

  it('is false for what is no address', () => {
    expect(sameAddress('localhost', 'localhost')).toBe(false);
  });
});
