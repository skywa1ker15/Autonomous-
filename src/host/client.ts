/** The interface's end of the channel. Which world it reaches is decided by the page address alone. */
import { decode, encode } from '../engine/core/codec.ts';
import type { Command, HostMsg, Link } from './protocol.ts';

type LinkState = 'connecting' | 'open' | 'lost';

class Channel {
  private fns = new Set<(m: HostMsg) => void>();
  private stateFns = new Set<(s: LinkState) => void>();
  /** messages that arrived before anyone listened */
  private early: HostMsg[] | null = [];
  state: LinkState = 'connecting';

  emit(m: HostMsg): void { if (this.early) this.early.push(m); else for (const f of this.fns) f(m); }
  set(s: LinkState): void { if (s === this.state) return; this.state = s; for (const f of this.stateFns) f(s); }
  on = (fn: (m: HostMsg) => void): (() => void) => {
    this.fns.add(fn);
    const early = this.early; this.early = null;
    for (const m of early ?? []) fn(m);
    return () => { this.fns.delete(fn); };
  };
  /** Also reports the present state at once. */
  onState = (fn: (s: LinkState) => void): (() => void) => { this.stateFns.add(fn); fn(this.state); return () => { this.stateFns.delete(fn); }; };
}

const UNLOAD_GRACE_MS = 150;

/** A world simulated in this browser. */
export function openWorkerLink(): Link {
  const ch = new Channel();
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent<HostMsg>) => { ch.set('open'); ch.emit(e.data); };
  worker.onerror = (e) => { console.error(e.message || 'the world could not be started'); if (ch.state === 'connecting') ch.set('lost'); };
  const send = (c: Command): void => worker.postMessage(c);
  // The last dependable moments before a tab is closed, discarded or frozen.
  const onHide = (): void => { if (document.visibilityState === 'hidden') send({ t: 'save' }); };
  const onLeave = (e: PageTransitionEvent): void => {
    send({ t: 'save' });
    // The worker dies with the page. Holding the page a moment longer lets the save, running in parallel, finish.
    if (!e.persisted) for (const until = performance.now() + UNLOAD_GRACE_MS; performance.now() < until;);
  };
  document.addEventListener('visibilitychange', onHide);
  addEventListener('pagehide', onLeave);
  return {
    send, on: ch.on, onState: ch.onState,
    close() {
      document.removeEventListener('visibilitychange', onHide);
      removeEventListener('pagehide', onLeave);
      const asked = Date.now(), end = (): void => { clearTimeout(limit); worker.terminate(); };
      const limit = setTimeout(end, 3000);
      worker.onmessage = (e: MessageEvent<HostMsg>) => { const m = e.data; if (m.t === 'status' && (m.savedAt >= asked || !m.durable)) end(); };
      send({ t: 'save' });
      ch.set('lost');
    },
  };
}

const BACKOFF_MIN = 500, BACKOFF_MAX = 15_000;
/** The server speaks at least every 10 s; longer silence means the connection is dead even if the socket has not noticed. */
const SILENCE_MS = 35_000;
/** An exported world is one message, during which nothing else can arrive. */
const SILENCE_EXPORT_MS = 15 * 60_000;

/** A world running on a server, whether or not anyone is connected. */
export function openServerLink(url: string): Link {
  const ch = new Channel();
  let ws: WebSocket | null = null, closed = false, delay = BACKOFF_MIN, heard = 0, patience = SILENCE_MS;
  let retry: ReturnType<typeof setTimeout> | undefined;
  /** commands given before the first connection; later ones are not queued, because acting on them minutes afterwards would surprise */
  let waiting: Command[] | null = [];
  let opening: Command = { t: 'open', fallback: {} };
  const watching = new Map<Command['t'], Command>();

  const again = (): void => {
    ws = null; ch.set('lost');
    if (closed) return;
    clearTimeout(retry);
    retry = setTimeout(connect, delay * (0.5 + Math.random() * 0.5));
    delay = Math.min(BACKOFF_MAX, delay * 2);
  };
  const connect = (): void => {
    if (closed) return;
    ch.set('connecting');
    let s: WebSocket;
    try { s = new WebSocket(url); } catch (e) { console.error(e); closed = true; ch.set('lost'); return; } // malformed or insecure address: retrying cannot help
    ws = s; s.binaryType = 'arraybuffer';
    s.onopen = () => {
      heard = Date.now(); patience = SILENCE_MS; ch.set('open');
      s.send(encode(opening));
      for (const c of watching.values()) s.send(encode(c));
      for (const c of waiting ?? []) s.send(encode(c));
      waiting = null;
    };
    s.onmessage = (e: MessageEvent<ArrayBuffer>) => {
      heard = Date.now(); delay = BACKOFF_MIN;
      let m: HostMsg;
      try { m = decode(new Uint8Array(e.data)) as HostMsg; } catch (err) { console.error(err); s.close(); return; }
      if (m.t === 'export') patience = SILENCE_MS;
      ch.emit(m);
    };
    s.onclose = () => { if (ws === s) again(); };
  };
  const watchdog = setInterval(() => { const s = ws; if (s && s.readyState === WebSocket.OPEN && Date.now() - heard > patience) { again(); s.close(); } }, 5000);
  // Do not sit out a long back-off when the network has just returned.
  const online = (): void => { if (!ws && !closed) { delay = BACKOFF_MIN; clearTimeout(retry); connect(); } };
  addEventListener('online', online);
  connect();
  return {
    on: ch.on, onState: ch.onState,
    send(c) {
      if (c.t === 'open') opening = c;
      const subscription = c.t === 'inspect' || c.t === 'inspectCommunity' || c.t === 'inspectCell';
      if (subscription) watching.set(c.t, c);
      if (c.t === 'export') patience = SILENCE_EXPORT_MS;
      if (ws?.readyState === WebSocket.OPEN) ws.send(encode(c));
      else if (waiting && c.t !== 'open' && !subscription) waiting.push(c);
    },
    close() { closed = true; clearTimeout(retry); clearInterval(watchdog); removeEventListener('online', online); ws?.close(); ch.set('lost'); },
  };
}

/**
 * `?server=wss://host/ws` names a world on a server; http(s) addresses and paths relative to the page
 * are accepted too. `&token=` is passed on. Returns null when the world should live in this browser.
 */
export function serverUrl(page: string): string | null {
  const here = new URL(page), want = here.searchParams.get('server');
  if (!want || want === 'none') return null;
  const u = new URL(want, page);
  u.protocol = u.protocol === 'https:' || u.protocol === 'wss:' ? 'wss:' : 'ws:';
  if (/^\w+:\/\//.test(want) && u.pathname === '/') u.pathname = '/ws';
  const token = here.searchParams.get('token');
  if (token && !u.searchParams.has('token')) u.searchParams.set('token', token);
  u.hash = '';
  return u.href;
}
export function openLink(): Link {
  let url: string | null = null;
  try { url = serverUrl(location.href); } catch (e) { console.error('unusable ?server= address', e); }
  return url ? openServerLink(url) : openWorkerLink();
}
