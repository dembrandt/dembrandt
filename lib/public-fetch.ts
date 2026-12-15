import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

function ranges(v4: Array<[string, number]>, v6: Array<[string, number]>): BlockList {
  const list = new BlockList();
  for (const [net, bits] of v4) list.addSubnet(net, bits, 'ipv4');
  for (const [net, bits] of v6) list.addSubnet(net, bits, 'ipv6');
  return list;
}

const LOCAL_V4: Array<[string, number]> = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16],
];
const LOCAL_V6: Array<[string, number]> = [['::1', 128], ['fc00::', 7], ['fe80::', 10]];
const LOCAL = ranges(LOCAL_V4, LOCAL_V6);
const PRIVATE = ranges(
  [...LOCAL_V4, ['192.0.0.0', 24], ['168.63.129.16', 32], ['224.0.0.0', 3]],
  [...LOCAL_V6, ['::', 96], ['::ffff:0:0:0', 96], ['2001::', 32], ['64:ff9b:1::', 48], ['2002::', 16], ['fec0::', 10], ['ff00::', 8]],
);

const LOOPBACK = ranges([['127.0.0.0', 8]], [['::1', 128]]);

export type Resolve = (hostname: string) => Promise<string[]>;

const resolveAll: Resolve = async (hostname) => (await lookup(hostname, { all: true })).map((a) => a.address);

function embeddedV4(address: string): string {
  if (isIP(address) !== 6) return address;
  const m = /^\[64:ff9b::(?:(?:([0-9a-f]{1,4}):)?([0-9a-f]{1,4}))?\]$/.exec(new URL(`http://[${address.split('%')[0]}]`).hostname);
  if (!m) return address;
  const [hi, lo] = [m[1] ?? '0', m[2] ?? '0'].map((h) => parseInt(h, 16));
  return [hi >> 8, hi & 255, lo >> 8, lo & 255].join('.');
}

function inRanges(list: BlockList, raw: string): boolean {
  const address = embeddedV4(raw);
  return list.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4');
}

export function isPrivateAddress(address: string): boolean {
  return !isIP(address) || inRanges(PRIVATE, address);
}

async function addressesOf(url: string, resolve: Resolve, signal?: AbortSignal | null): Promise<string[]> {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) return [host];
  if (!signal) return resolve(host);
  signal.throwIfAborted();
  return new Promise((ok, fail) => {
    signal.addEventListener('abort', () => fail(signal.reason), { once: true });
    resolve(host).then(ok, fail);
  });
}

const isLoopback = (address: string) => LOOPBACK.check(embeddedV4(address), isIP(embeddedV4(address)) === 6 ? 'ipv6' : 'ipv4');

export function mayReach(address: string, local: boolean): boolean {
  return !isPrivateAddress(address) || (local && isLoopback(address));
}

/** Whether a URL names this machine. A host that does not resolve does not. */
export async function isThisMachine(url: string, resolve: Resolve = resolveAll): Promise<boolean> {
  const addresses = await addressesOf(url, resolve).catch((): string[] => []);
  return addresses.length > 0 && addresses.every(isLoopback);
}

/** Why a page may not lead the browser here, or null when it may. Only a page on this machine leads to this machine. */
export async function refusedHop(url: string, from: string, env: NodeJS.ProcessEnv = process.env, resolve: Resolve = resolveAll): Promise<string | null> {
  const refused = await refusedTarget(url, env, resolve);
  if (refused || env.DEMBRANDT_ALLOW_PRIVATE_FETCH === '1') return refused;
  const there = await addressesOf(url, resolve).catch((): string[] => []);
  if (there.length > 0 && !there.some(isLoopback)) return null;
  if (await isThisMachine(from, resolve)) return null;
  return `${new URL(url).hostname} is this machine, and ${new URL(from).hostname} is not. To extract a local page, pass its own address as url.`;
}

/** Why an MCP client may not send the browser to this URL, or null when it may. */
export async function refusedTarget(url: string, env: NodeJS.ProcessEnv = process.env, resolve: Resolve = resolveAll): Promise<string | null> {
  let target: URL;
  try { target = new URL(url); } catch { return `Not a URL: ${url}`; }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') return `Only http and https pages are extracted, not ${target.protocol}`;
  if (env.DEMBRANDT_ALLOW_PRIVATE_FETCH === '1') return null;
  const addresses = await addressesOf(url, resolve).catch(() => null);
  if (!addresses?.length) return `${target.hostname} does not resolve, so it cannot be checked against private addresses.`;
  const exposed = addresses.filter((a) => isPrivateAddress(a) && !isLoopback(a));
  if (exposed.length === 0) return null;
  return `${target.hostname} is a local or private address. To extract it, ask the user to set DEMBRANDT_ALLOW_PRIVATE_FETCH=1 in the MCP server config.`;
}

const MAX_REDIRECTS = 5;
export function pageIsLocal(pageUrl: string): boolean {
  const host = new URL(pageUrl).hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (isIP(host)) return inRanges(LOCAL, host);
  return host === 'localhost' || host.endsWith('.localhost');
}

export async function fetchFromPage(
  url: string,
  pageUrl: string,
  init: RequestInit = {},
  { fetchImpl = fetch, resolve = resolveAll }: { fetchImpl?: typeof fetch; resolve?: Resolve } = {},
): Promise<Response> {
  const local = pageIsLocal(pageUrl) || process.env.DEMBRANDT_ALLOW_PRIVATE_FETCH === '1';
  let target = new URL(url).href;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!/^https?:/.test(target)) throw new Error('only http and https are fetched');
    if (!local) {
      const found = await addressesOf(target, resolve, init.signal);
      if (found.length === 0 || found.some(isPrivateAddress)) throw new Error('a public page named a private address');
    }
    const res = await fetchImpl(target, { ...init, redirect: 'manual' });
    const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
    if (!location) return res;
    await res.body?.cancel();
    target = new URL(location, target).href;
  }
  throw new Error('too many redirects');
}
