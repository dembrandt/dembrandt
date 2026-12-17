import { lookup } from 'node:dns';
import http from 'node:http';
import type { AddressInfo, LookupFunction } from 'node:net';
import net, { isIP } from 'node:net';
import { isLoopback, mayReach } from './public-fetch.js';
import { onlyBrowserCanUse, openTunnel, throughProxy, upstreamProxy, UpstreamProxyError } from './upstream-proxy.js';

export type LookupAll = (host: string, done: (err: Error | null, addresses: Array<{ address: string; family: number }>) => void) => void;

const systemLookup: LookupAll = (host, done) => lookup(host, { all: true }, done);
const MAX_HEADER_BYTES = 256 * 1024;
const MAX_NAMED = 1000;
const UNSPECIFIED = new Set(['0.0.0.0', '::']);
const HOP_HEADERS = new Set(['connection', 'keep-alive', 'proxy-connection', 'proxy-authorization']);

export class RefusedHost extends Error {}

/** A blocking resolver answers with the unspecified address: nothing was asked of this network. */
class BlockedName extends RefusedHost { code = 'EBLOCKED'; }

export interface GuardProxy {
  server: string;
  refused: ReadonlySet<string>;
  failed: ReadonlyMap<string, string>;
  close: () => Promise<void>;
}

function forwarded(raw: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < raw.length; i += 2) if (!HOP_HEADERS.has(raw[i].toLowerCase())) out.push(raw[i], raw[i + 1]);
  return out;
}

const endpoint = (url: URL) => `${url.hostname}:${url.port || (url.protocol === 'https:' ? 443 : 80)}`;

export const PROXY_HINT = 'If this network needs a proxy to reach the web, ask the user to set HTTPS_PROXY in the MCP server config';
export const CERTIFICATE_HINT = 'If this network checks traffic with its own certificate authority, that certificate has to be trusted by the system (macOS, Windows) or added to the NSS database Chromium reads (Linux, with certutil).';
const NO_ANSWER = `did not answer. ${PROXY_HINT}`;
const REASONS: Record<string, string> = {
  ECONNREFUSED: 'refused the connection',
  EBLOCKED: 'is blocked by the DNS resolver of this network',
  ECONNRESET: 'closed the connection',
  ENOTFOUND: 'does not resolve. Check the URL',
  EAI_AGAIN: 'does not resolve. Check the URL',
  ETIMEDOUT: NO_ANSWER,
  EHOSTUNREACH: NO_ANSWER,
  ENETUNREACH: NO_ANSWER,
  EPROXY: 'could not be reached: the proxy named in HTTPS_PROXY or HTTP_PROXY does not answer',
  EPROXYAUTH: 'could not be reached: the proxy wants a user name and password. Ask the user to put them in HTTPS_PROXY and HTTP_PROXY, in the MCP server config',
  EPROXYURL: 'could not be reached: the address in HTTPS_PROXY or HTTP_PROXY cannot be read. Special characters in its password have to be percent-encoded',
  EPROXYDENIED: 'could not be reached: the proxy refused the connection',
};

export function guardReason(guard: GuardProxy | null, failedUrl: string | null, message: string): string | null {
  if (!guard || !failedUrl || !/net::ERR_(EMPTY_RESPONSE|TUNNEL_CONNECTION_FAILED)/.test(message)) return null;
  const url = new URL(failedUrl);
  if (guard.refused.has(url.hostname)) {
    return `The page led the browser to ${url.hostname}, a local or private address. To allow it, ask the user to set DEMBRANDT_ALLOW_PRIVATE_FETCH=1 in the MCP server config.`;
  }
  const reason = REASONS[guard.failed.get(endpoint(url)) ?? ''];
  return reason ? `${endpoint(url)} ${reason}.` : null;
}

export function guardApplies(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): boolean {
  if (env.DEMBRANDT_ALLOW_PRIVATE_FETCH === '1' || env.BROWSER_CDP_ENDPOINT) return false;
  return !(platform === 'linux' && onlyBrowserCanUse(env));
}

/** Launch settings that send everything through the guard. WebRTC would otherwise open UDP around any proxy. */
export function guardLaunch(guard: GuardProxy) {
  return {
    proxy: { server: guard.server, bypass: '<-loopback>' },
    args: ['--force-webrtc-ip-handling-policy=disable_non_proxied_udp'],
  };
}

/** Without an upstream proxy, checks and connects to the same resolved address. An upstream proxy resolves the name again itself. */
export async function startGuardProxy({ local = false, lookupAll = systemLookup, env = process.env }: { local?: boolean; lookupAll?: LookupAll; env?: NodeJS.ProcessEnv } = {}): Promise<GuardProxy> {
  const refused = new Set<string>();
  const failed = new Map<string, string>();
  const open = new Set<net.Socket>();
  const agent = new http.Agent({ keepAlive: true });

  const guardedLookup: LookupFunction = (host, options, done) => {
    lookupAll(host, (err, addresses) => {
      if (err) return done(err, []);
      if (addresses.length > 0 && addresses.every((a) => UNSPECIFIED.has(a.address))) return done(new BlockedName(host), []);
      if (addresses.length === 0 || !addresses.every((a) => mayReach(a.address, local))) return done(new RefusedHost(host), []);
      if (options.all) done(null, addresses);
      else done(null, addresses[0].address, addresses[0].family);
    });
  };
  const target = (url: URL) => {
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (isIP(host) && !mayReach(host, local)) throw new RefusedHost(host);
    return { host, port: Number(url.port || 80), lookup: guardedLookup };
  };
  /** Calls `go` with the proxy to use: none for a name that turns out to be this machine. */
  const route = (url: URL, proxy: URL | null, fail: (err: Error) => void, go: (proxy: URL | null) => void) => {
    const { host } = target(url);
    if (!proxy || isIP(host)) return go(proxy);
    guardedLookup(host, { all: true }, (err, found) => {
      if (err) return fail(err);
      const here = Array.isArray(found) && found.every((a) => isLoopback(a.address));
      try { go(here ? null : proxy); } catch (thrown) { fail(thrown as Error); }
    });
  };
  const note = (url: URL | null, err: NodeJS.ErrnoException) => {
    if (!url) return;
    if (err instanceof RefusedHost && !(err instanceof BlockedName)) { if (refused.size < MAX_NAMED) refused.add(url.hostname); }
    else if (failed.size < MAX_NAMED) failed.set(endpoint(url), err.code ?? err.message);
  };

  const server = http.createServer({ maxHeaderSize: MAX_HEADER_BYTES }, (req, res) => {
    let url: URL | null = null;
    const fail = (err: Error) => { note(url, err); res.destroy(); };
    try {
      const asked = new URL(req.url ?? '');
      url = asked;
      const path = (req.url ?? '').replace(/^[^:]+:\/\/[^/?#]*/, '') || '/';
      route(asked, upstreamProxy(asked, false, env), fail, (proxy) => {
        if (res.destroyed) return;
        const { request, auth, ...via } = proxy ? throughProxy(proxy, req.url ?? '') : { request: http.request, auth: [], ...target(asked), agent, path };
        const upstream = request({ ...via, method: req.method, headers: [...forwarded(req.rawHeaders), ...auth], setHost: false, insecureHTTPParser: true, maxHeaderSize: MAX_HEADER_BYTES }, (answer) => {
          if (proxy && answer.statusCode === 407) { answer.destroy(); return fail(new UpstreamProxyError('EPROXYAUTH')); }
          failed.delete(endpoint(asked));
          try {
            res.writeHead(answer.statusCode ?? 502, answer.statusMessage, forwarded(answer.rawHeaders));
            answer.on('error', () => res.destroy());
            answer.pipe(res);
          } catch (err) {
            fail(err as Error);
          }
        });
        upstream.on('error', (err) => fail(proxy ? new UpstreamProxyError('EPROXY') : err));
        upstream.on('upgrade', (_answer, socket) => { socket.destroy(); res.destroy(); });
        res.on('close', () => upstream.destroy());
        req.pipe(upstream);
      });
    } catch (err) {
      fail(err as Error);
    }
  });

  server.on('connect', (req, client: net.Socket, head) => {
    let url: URL | null = null;
    const fail = (err: Error) => {
      note(url, err);
      client.end(`HTTP/1.1 ${err instanceof RefusedHost ? '403 Forbidden' : '502 Bad Gateway'}\r\n\r\n`);
    };
    client.on('error', () => client.destroy());
    try {
      const asked = new URL(`http://${req.url}`);
      url = asked;
      const relay = (upstream: net.Socket, early?: Buffer) => {
        failed.delete(endpoint(asked));
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (early && early.length > 0) client.write(early);
        if (head.length > 0) upstream.write(head);
        upstream.pipe(client);
        client.pipe(upstream);
        upstream.on('close', () => {
          if (!upstream.readableEnded) { client.destroy(); return; }
          client.unpipe(upstream);
          client.resume();
        });
      };
      const track = (upstream: net.Socket) => {
        open.add(upstream);
        upstream.on('close', () => open.delete(upstream));
        client.on('close', () => upstream.destroy());
      };
      route(asked, upstreamProxy(asked, true, env), fail, (proxy) => {
        if (client.destroyed) return;
        if (proxy) {
          const asking = openTunnel(proxy, endpoint(asked), (err, upstream, early) => {
            if (err || !upstream) return fail(err ?? new UpstreamProxyError('EPROXY'));
            track(upstream);
            upstream.on('error', () => client.destroy());
            relay(upstream, early);
          });
          asking.on('socket', track);
          return;
        }
        const upstream = net.connect(target(asked));
        track(upstream);
        let ready = false;
        upstream.once('connect', () => { ready = true; relay(upstream); });
        upstream.on('error', (err) => (ready ? client.destroy() : fail(err)));
      });
    } catch (err) {
      fail(err as Error);
    }
  });
  server.on('connection', (socket) => { open.add(socket); socket.on('close', () => open.delete(socket)); });

  await new Promise<void>((ok, bad) => { server.once('error', bad); server.listen(0, '127.0.0.1', ok); });
  return {
    server: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    refused,
    failed,
    close: () => new Promise((ok) => {
      server.close(() => ok());
      agent.destroy();
      for (const socket of open) socket.destroy();
    }),
  };
}
