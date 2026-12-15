import { lookup } from 'node:dns';
import http from 'node:http';
import type { AddressInfo, LookupFunction } from 'node:net';
import net, { isIP } from 'node:net';
import { mayReach } from './public-fetch.js';

/** Resolves every address of a host. Stands in for DNS in tests. */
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
  /** Hosts the browser asked for and was not let through to. */
  refused: ReadonlySet<string>;
  /** The connection error code of each host:port that last failed to connect. */
  failed: ReadonlyMap<string, string>;
  close: () => Promise<void>;
}

function forwarded(raw: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < raw.length; i += 2) if (!HOP_HEADERS.has(raw[i].toLowerCase())) out.push(raw[i], raw[i + 1]);
  return out;
}

const endpoint = (url: URL) => `${url.hostname}:${url.port || (url.protocol === 'https:' ? 443 : 80)}`;

export const PROXY_HINT = 'If this network needs a proxy to reach the web, ask the user to set DEMBRANDT_ALLOW_PRIVATE_FETCH=1: the system proxy is then used, and private addresses are no longer refused';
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
};

/** Why opening a page failed, when the guard knows. `failedUrl` is the address that failed, past any redirect. */
export function guardReason(guard: GuardProxy | null, failedUrl: string | null, message: string): string | null {
  if (!guard || !failedUrl || !/net::ERR_(EMPTY_RESPONSE|TUNNEL_CONNECTION_FAILED)/.test(message)) return null;
  const url = new URL(failedUrl);
  if (guard.refused.has(url.hostname)) {
    return `The page led the browser to ${url.hostname}, a local or private address. To allow it, ask the user to set DEMBRANDT_ALLOW_PRIVATE_FETCH=1 in the MCP server config.`;
  }
  const reason = REASONS[guard.failed.get(endpoint(url)) ?? ''];
  return reason ? `${endpoint(url)} ${reason}.` : null;
}

/** On Linux the browser takes its proxy from the environment. A network that needs one has no direct way out. */
export function guardApplies(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): boolean {
  if (env.DEMBRANDT_ALLOW_PRIVATE_FETCH === '1' || env.BROWSER_CDP_ENDPOINT) return false;
  const proxied = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy'].some((name) => env[name]);
  return !(platform === 'linux' && proxied);
}

/** Launch settings that send everything through the guard. WebRTC would otherwise open UDP around any proxy. */
export function guardLaunch(guard: GuardProxy) {
  return {
    proxy: { server: guard.server, bypass: '<-loopback>' },
    args: ['--force-webrtc-ip-handling-policy=disable_non_proxied_udp'],
  };
}

/**
 * A proxy on this machine that every browser connection goes through. It checks the address a host
 * resolved to and connects to that same address, so a redirect, a frame, a subresource or a name that
 * changes its address between check and use cannot reach a private host.
 */
export async function startGuardProxy({ local = false, lookupAll = systemLookup }: { local?: boolean; lookupAll?: LookupAll } = {}): Promise<GuardProxy> {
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
      const upstream = http.request({ ...target(asked), agent, method: req.method, path, headers: forwarded(req.rawHeaders), setHost: false, insecureHTTPParser: true, maxHeaderSize: MAX_HEADER_BYTES }, (answer) => {
        failed.delete(endpoint(asked));
        try {
          res.writeHead(answer.statusCode ?? 502, answer.statusMessage, forwarded(answer.rawHeaders));
          answer.on('error', () => res.destroy());
          answer.pipe(res);
        } catch (err) {
          fail(err as Error);
        }
      });
      upstream.on('error', fail);
      upstream.on('upgrade', (_answer, socket) => { socket.destroy(); res.destroy(); });
      res.on('close', () => upstream.destroy());
      req.pipe(upstream);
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
      const upstream = net.connect(target(asked));
      open.add(upstream);
      let ready = false;
      upstream.once('connect', () => {
        ready = true;
        failed.delete(endpoint(asked));
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head.length > 0) upstream.write(head);
        upstream.pipe(client);
        client.pipe(upstream);
      });
      upstream.on('error', (err) => (ready ? client.destroy() : fail(err)));
      upstream.on('close', () => {
        open.delete(upstream);
        if (!ready) return;
        if (!upstream.readableEnded) { client.destroy(); return; }
        client.unpipe(upstream);
        client.resume();
      });
      client.on('close', () => upstream.destroy());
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
