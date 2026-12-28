import { expect, test } from 'bun:test';
import { packetUrl, setWebsite, siteRequest, websiteUrl } from '../src/ui/website.ts';
import { CLIENT_PACKET_SIZES, SERVER_PACKET_SIZES } from '../src/game/shared/packet-sizes.ts';

test('5400 writes two strings and a byte into the variable-length packet 59', () => {
  expect([...siteRequest('www', 'parents.ws', 0)]).toEqual([119, 119, 119, 0, 112, 97, 114, 101, 110, 116, 115, 46, 119, 115, 0, 0]);
  expect(CLIENT_PACKET_SIZES[59]).toBe(-1);
});
test('packet 49 carries a whole address, opened as it is', () => {
  const url = packetUrl(new TextEncoder().encode('https://example.org/a\0'));
  expect(url).toBe('https://example.org/a');
  setWebsite('https://site.test'); expect(websiteUrl(url)).toBe(url); expect(websiteUrl('parents.ws')).toBe('https://site.test/pages/parents'); setWebsite('');
  expect(SERVER_PACKET_SIZES[49]).toBeDefined();
});
