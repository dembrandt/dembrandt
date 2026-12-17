import http from 'node:http';
import https from 'node:https';
import { isIP, type Socket } from 'node:net';

type Env = NodeJS.ProcessEnv;

export class UpstreamProxyError extends Error {
  constructor(readonly code: 'EPROXY' | 'EPROXYAUTH' | 'EPROXYDENIED' | 'EPROXYURL') { super(code); }
}

const bare = (host: string) => host.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();

function proxyFor(secure: boolean, env: Env): URL | null {
  const names = secure ? ['https_proxy', 'HTTPS_PROXY'] : ['http_proxy', 'HTTP_PROXY'];
  const value = [...names, 'all_proxy', 'ALL_PROXY'].map((name) => env[name]?.trim()).find(Boolean);
  if (!value) return null;
  try { return new URL(value.includes('://') ? value : `http://${value}`); } catch { throw new UpstreamProxyError('EPROXYURL'); }
}

const readableProxy = (secure: boolean, env: Env) => { try { return proxyFor(secure, env); } catch { return null; } };

const speaksHttp = (proxy: URL | null) => proxy?.protocol === 'http:' || proxy?.protocol === 'https:';

/** A SOCKS proxy stays with the browser. */
export function onlyBrowserCanUse(env: Env): boolean {
  return [true, false].some((secure) => {
    const proxy = readableProxy(secure, env);
    return proxy !== null && !speaksHttp(proxy);
  });
}

const exceptions = (env: Env) => (env.no_proxy || env.NO_PROXY || '').toLowerCase().split(/[\s,]+/).filter(Boolean);

function bypassed(url: URL, env: Env): boolean {
  const host = bare(url.hostname);
  if (host === 'localhost' || host.endsWith('.localhost') || host === '::1' || (isIP(host) === 4 && host.startsWith('127.'))) return true;
  return exceptions(env).some((entry) => {
    if (entry === '*') return true;
    const [, name, port] = /^(.*?)(?::(\d+))?$/.exec(isIP(entry) ? `[${entry}]` : entry) ?? [];
    if (port && port !== (url.port || (url.protocol === 'https:' ? '443' : '80'))) return false;
    const suffix = bare(name).replace(/^\*?\./, '');
    return host === suffix || (!isIP(suffix) && host.endsWith(`.${suffix}`));
  });
}

export function upstreamProxy(url: URL, secure: boolean, env: Env = process.env): URL | null {
  if (bypassed(url, env)) return null;
  const proxy = proxyFor(secure, env);
  return speaksHttp(proxy) ? proxy : null;
}

const decoded = (text: string) => { try { return decodeURIComponent(text); } catch { return text; } };

/** `path` is the full URL, or host:port for a tunnel. Node's shared agent may proxy a second time, so it is not used. */
export function throughProxy(proxy: URL, path: string) {
  const credentials = `${decoded(proxy.username)}:${decoded(proxy.password)}`;
  return {
    host: bare(proxy.hostname),
    port: Number(proxy.port || (proxy.protocol === 'https:' ? 443 : 80)),
    path,
    agent: false as const,
    auth: credentials === ':' ? [] : ['Proxy-Authorization', `Basic ${Buffer.from(credentials).toString('base64')}`],
    request: proxy.protocol === 'https:' ? https.request : http.request,
  };
}

export function openTunnel(proxy: URL, endpoint: string, done: (err: Error | null, socket?: Socket, head?: Buffer) => void): http.ClientRequest {
  const { request, auth, ...to } = throughProxy(proxy, endpoint);
  const req = request({ ...to, method: 'CONNECT', headers: ['Host', endpoint, ...auth] });
  const refused = (status?: number) => done(new UpstreamProxyError(status === 407 ? 'EPROXYAUTH' : 'EPROXYDENIED'));
  req.on('connect', (res, socket, head) => {
    if (res.statusCode === 200) return done(null, socket, head);
    socket.destroy();
    refused(res.statusCode);
  });
  req.on('response', (res) => { res.destroy(); refused(res.statusCode); });
  req.on('error', () => done(new UpstreamProxyError('EPROXY')));
  req.end();
  return req;
}

/** Playwright sends localhost to a proxy unless the bypass list names it, and reads a bare domain without its subdomains. */
const bypassList = (env: Env) => ['localhost', '127.0.0.1', '[::1]', ...exceptions(env).flatMap((entry) => {
  const name = entry.replace(/^\*?\./, '');
  return /^[\d.:/*]+$/.test(name) ? [name] : [name, `*.${name}`];
})].join(',');

/** Chromium drops a user name and password it finds in the environment, so the launch has to name them. */
export function launchProxy(env: Env = process.env, platform: NodeJS.Platform = process.platform) {
  const proxy = readableProxy(true, env);
  if (platform !== 'linux' || !proxy || !speaksHttp(proxy) || !proxy.username || exceptions(env).includes('*')) return undefined;
  return { server: `${proxy.protocol}//${proxy.host}`, username: decoded(proxy.username), password: decoded(proxy.password), bypass: bypassList(env) };
}
