/** HTTP + WebSocket face of a WorldHost. The world never waits for, or depends on, anyone connected here. */
import { createHash, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { isIP, type Socket } from 'node:net';
import { extname, join, sep } from 'node:path';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { decode, encode } from '../engine/core/codec.ts';
import type { Command, HostMsg } from '../host/protocol.ts';
import type { WorldHost } from '../host/WorldHost.ts';

export interface ServerOptions {
  host: WorldHost;
  /** directory with the built interface; missing is fine */
  staticDir: string;
  /** empty = everyone who may connect is an operator */
  operatorToken?: string;
  /** exact origins, or '*'. undefined = see originAllowed */
  allowedOrigins?: string[];
  maxViewers?: number;
  /** ms without any sign of life after which a viewer is let go */
  goneMs?: number;
}

const VIEWER_PAYLOAD = 64 * 1024, OPERATOR_PAYLOAD = 256 * 1024 * 1024;
/** Above SKIP, messages that the next one supersedes are left out; above DROP the viewer is hopelessly behind. */
const SKIP_BYTES = 1024 * 1024, DROP_BYTES = 64 * 1024 * 1024;
const SUPERSEDED = new Set<HostMsg['t']>(['frame', 'pulse', 'layers']);
const VIEWER_RATE = 30, VIEWER_BURST = 90;
const PING_MS = 15_000, HEARTBEAT_MS = 10_000;
/** A viewer that has neither answered nor taken a single byte for this long is gone. Long, because an answer queues behind whatever a slow line is still receiving. */
const GONE_MS = 60_000;

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webp': 'image/webp', '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8', '.map': 'application/json',
};

const digest = (s: string): Buffer => createHash('sha256').update(s).digest();
/** Constant-time in both content and length. */
export const tokenMatches = (given: string | null, expected: string): boolean => given !== null && timingSafeEqual(digest(given), digest(expected));

/**
 * Browsers let any page open a socket to any host, so without a token the origin is the only defence:
 * then only pages from this server or this machine are accepted unless origins are listed explicitly.
 * A hostile site can point its own domain name at this address and so appear to be "this server" (DNS
 * rebinding), so a public name counts only if it is listed; addresses and local names cannot be faked that way.
 */
export function originAllowed(origin: string | undefined, hostHeader: string | undefined, o: Pick<ServerOptions, 'allowedOrigins' | 'operatorToken'>): boolean {
  if (origin === undefined) return true; // not a browser
  if (o.allowedOrigins) return o.allowedOrigins.includes('*') || o.allowedOrigins.includes(origin);
  if (o.operatorToken) return true;
  try {
    const u = new URL(origin);
    const name = u.hostname.replace(/^\[|\]$/g, '');
    if (['localhost', '127.0.0.1', '::1'].includes(name)) return true;
    return u.host === hostHeader && (isIP(name) !== 0 || !name.includes('.') || name.endsWith('.local'));
  } catch { return false; }
}

async function serveFile(req: IncomingMessage, res: ServerResponse, root: string, pathname: string): Promise<boolean> {
  let rel: string;
  try { rel = decodeURIComponent(pathname); } catch { return false; }
  if (rel.includes('\0')) return false;
  if (rel.endsWith('/')) rel += 'index.html';
  let file: string, size: number;
  try {
    const base = await realpath(root);
    // Resolved after following links, so neither ".." nor a symlink can lead outside.
    file = await realpath(join(base, rel));
    if (!file.startsWith(base + sep)) return false;
    const s = await stat(file);
    if (!s.isFile()) return false;
    size = s.size;
  } catch { return false; }
  res.writeHead(200, {
    'content-type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream', 'content-length': size,
    // Vite puts a content hash in everything under assets/.
    'cache-control': rel.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  if (req.method === 'HEAD') { res.end(); return true; }
  const stream = createReadStream(file);
  stream.on('error', () => res.destroy());
  res.on('close', () => stream.destroy());
  stream.pipe(res);
  return true;
}

export function createWorldServer(o: ServerOptions): { http: Server; close(): Promise<void> } {
  const { host } = o, gone = o.goneMs ?? GONE_MS;
  /** Broadcasts hand the same object to every viewer; encode it once. */
  const encoded = new WeakMap<HostMsg, Uint8Array>();
  const bytesOf = (m: HostMsg): Uint8Array => {
    let b = encoded.get(m);
    if (!b) encoded.set(m, b = encode(m));
    return b;
  };

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer'); // the address may carry a token
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { allow: 'GET, HEAD' }).end(); return; }
    let url: URL;
    try { url = new URL(req.url ?? '/', 'http://x'); } catch { res.writeHead(400).end(); return; }
    if (url.pathname === '/health') {
      const s = host.status();
      const body = JSON.stringify({ ok: !host.faulted, phase: s.phase, worldId: s.worldId, tick: s.tick, population: host.population, targetTps: s.targetTps, actualTps: Math.round(s.actualTps * 10) / 10, savedAt: s.savedAt, durable: s.durable, viewers: host.viewerCount, ...(s.error ? { error: s.error } : {}) });
      res.writeHead(host.faulted ? 503 : 200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(req.method === 'HEAD' ? undefined : body);
      return;
    }
    if (url.pathname === '/' && !url.searchParams.has('server') && await stat(join(o.staticDir, 'index.html')).then((s) => s.isFile(), () => false)) {
      // The interface decides from its address where the world lives; served from here, it lives here.
      url.searchParams.set('server', './ws');
      res.writeHead(302, { location: `./?${url.searchParams}`, 'cache-control': 'no-store' }).end();
      return;
    }
    if (await serveFile(req, res, o.staticDir, url.pathname)) return;
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not found. The world is reachable at /ws and its condition at /health.\n');
  };
  const http = createServer((req, res) => {
    handle(req, res).catch((e) => { console.error(e); if (!res.headersSent) res.writeHead(500); res.end(); });
  });

  const viewers = new WebSocketServer({ noServer: true, maxPayload: VIEWER_PAYLOAD, perMessageDeflate: false });
  const operators = new WebSocketServer({ noServer: true, maxPayload: OPERATOR_PAYLOAD, perMessageDeflate: false });
  /** when each viewer last showed that it is still there */
  const heard = new WeakMap<WebSocket, number>();
  const sockets = (): WebSocket[] => [...viewers.clients, ...operators.clients];

  const refuse = (socket: Duplex, status: string): void => { socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); };
  http.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    let url: URL;
    try { url = new URL(req.url ?? '/', 'http://x'); } catch { refuse(socket, '400 Bad Request'); return; }
    if (url.pathname !== '/ws') { refuse(socket, '404 Not Found'); return; }
    if (!originAllowed(req.headers.origin, req.headers.host, o)) { refuse(socket, '403 Forbidden'); return; }
    const operator = !o.operatorToken || tokenMatches(url.searchParams.get('token'), o.operatorToken);
    if (!(operator && o.operatorToken) && sockets().length >= (o.maxViewers ?? 100)) { refuse(socket, '503 Service Unavailable'); return; }
    (operator ? operators : viewers).handleUpgrade(req, socket, head, (ws) => admit(ws, operator, socket as Socket));
  });

  function admit(ws: WebSocket, operator: boolean, socket: Socket): void {
    const touch = (): void => { heard.set(ws, performance.now()); };
    touch();
    // Any byte counts, not only pongs: those wait behind a large file the viewer is sending.
    socket.on('data', touch);
    // Fires only if nothing at all moved in either direction, not even part of a large message.
    socket.setTimeout(gone, () => ws.terminate());
    /** bytes of requested files not yet taken; asking for one is not falling behind */
    let files = 0;
    ws.on('error', () => ws.terminate());
    const connection = host.connect((m) => {
      if (ws.readyState !== ws.OPEN) return;
      if (ws.bufferedAmount - files > DROP_BYTES) { ws.terminate(); return; }
      if (ws.bufferedAmount > SKIP_BYTES && SUPERSEDED.has(m.t)) return;
      const b = bytesOf(m);
      if (m.t !== 'export') { ws.send(b); return; }
      files += b.length;
      ws.send(b, () => { files -= b.length; });
    }, { operator });
    ws.on('close', () => connection.close());
    let allowance = VIEWER_BURST, last = performance.now();
    ws.on('message', (data, isBinary) => {
      if (!operator) {
        const now = performance.now();
        allowance = Math.min(VIEWER_BURST, allowance + (now - last) / 1000 * VIEWER_RATE); last = now;
        if (--allowance < 0) { ws.close(1008, 'too many requests'); return; }
      }
      let c: Command;
      try {
        if (!isBinary) throw new Error('text');
        c = decode(data as Buffer) as Command;
      } catch { ws.close(1003, 'unreadable message'); return; }
      connection.receive(c);
    });
  }

  const ping = setInterval(() => {
    const now = performance.now();
    for (const ws of sockets()) {
      // While data is still queued here the socket's own timeout watches whether it moves.
      if (ws.bufferedAmount > 0) heard.set(ws, now);
      else if (now - heard.get(ws)! > gone) { ws.terminate(); continue; }
      ws.ping();
    }
  }, Math.min(PING_MS, gone / 4));
  const heartbeat = setInterval(() => host.heartbeat(), HEARTBEAT_MS);

  return {
    http,
    async close() {
      clearInterval(ping); clearInterval(heartbeat);
      for (const ws of sockets()) ws.close(1001, 'server is stopping');
      const cut = setTimeout(() => { for (const ws of sockets()) ws.terminate(); http.closeAllConnections(); }, 1000);
      await new Promise<void>((ok) => { http.close(() => ok()); http.closeIdleConnections(); });
      clearTimeout(cut);
    },
  };
}
