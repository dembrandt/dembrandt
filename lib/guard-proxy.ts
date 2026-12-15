import { lookup } from 'node:dns';
import http from 'node:http';
import type { AddressInfo, LookupFunction } from 'node:net';
import net, { isIP } from 'node:net';
import { mayReach } from './public-fetch.js';

/** Resolves every address of a host. Stands in for DNS in tests. */
export type LookupAll = (host: string, done: (err: Error | null, addresses: Array<{ address: string; family: number }>) => void) => void;

const systemLookup: LookupAll = (host, done) => lookup(host, { all: true }, done);
const HOP_HEADERS = new Set(['connection', 'keep-alive', 'proxy-connection', 'proxy-authorization']);

export class RefusedHost extends Error {}

export interface GuardProxy {
  server: string;
  /** Hosts the browser asked for and was not let through to. */
  refused: ReadonlySet<string>;
  /** The connection error code of each host that did not answer. */
  failed: ReadonlyMap<string, string>;
  close: () => Promise<void>;
}

function forwarded(raw: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < raw.length; i += 2) if (!HOP_HEADERS.has(raw[i].toLowerCase())) out.push(raw[i], raw[i + 1]);
  return out;
}

/** The refused host behind a failed navigation, when that is why it failed. */
export function refusedBy(guard: GuardProxy | null, message: string): string | null {
  if (!guard || !/net::ERR_(EMPTY_RESPONSE|TUNNEL_CONNECTION_FAILED)/.test(message)) return null;
  const host = [...guard.refused].at(-1);
  return host ? `The page led the browser to ${host}, a local or private address.` : null;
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
  const note = (host: string, err: NodeJS.ErrnoException) => {
    if (err instanceof RefusedHost) refused.add(host);
    else failed.set(host, err.code ?? err.message);
  };

  const server = http.createServer((req, res) => {
    let host = '';
    const fail = (err: Error) => { note(host, err); res.destroy(); };
    try {
      const url = new URL(req.url ?? '');
      host = url.hostname;
      const upstream = http.request({ ...target(url), agent, method: req.method, path: url.pathname + url.search, headers: forwarded(req.rawHeaders), setHost: false, insecureHTTPParser: true }, (answer) => {
        try {
          res.writeHead(answer.statusCode ?? 502, answer.statusMessage, forwarded(answer.rawHeaders));
          answer.on('error', () => res.destroy());
          answer.pipe(res);
        } catch (err) {
          fail(err as Error);
        }
      });
      upstream.on('error', fail);
      res.on('close', () => upstream.destroy());
      req.pipe(upstream);
    } catch (err) {
      fail(err as Error);
    }
  });

  server.on('connect', (req, client: net.Socket, head) => {
    let host = '';
    const fail = (err: Error) => {
      note(host, err);
      client.end(`HTTP/1.1 ${err instanceof RefusedHost ? '403 Forbidden' : '502 Bad Gateway'}\r\n\r\n`);
    };
    client.on('error', () => client.destroy());
    try {
      const url = new URL(`http://${req.url}`);
      host = url.hostname;
      const upstream = net.connect(target(url));
      open.add(upstream);
      let ready = false;
      upstream.once('connect', () => {
        ready = true;
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head.length > 0) upstream.write(head);
        upstream.pipe(client);
        client.pipe(upstream);
      });
      upstream.on('error', (err) => (ready ? client.destroy() : fail(err)));
      upstream.on('close', () => { open.delete(upstream); if (ready) client.destroy(); });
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
