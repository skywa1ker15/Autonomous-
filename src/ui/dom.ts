/** Small DOM toolkit. All text goes through text nodes, never markup, so nothing in a message can become HTML. */
export type Child = Node | string | number | null | undefined | false;
type Handlers = { [K in keyof HTMLElementEventMap]?: (e: HTMLElementEventMap[K]) => void };
export interface Props {
  class?: string; id?: string; title?: string; type?: string; role?: string; for?: string; name?: string; value?: string;
  tabindex?: number; disabled?: boolean; hidden?: boolean; placeholder?: string; href?: string;
  style?: Record<string, string>; on?: Handlers; attrs?: Record<string, string | number>;
}

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue;
    if (k === 'class') el.className = v as string;
    else if (k === 'style') for (const [p, s] of Object.entries(v as Record<string, string>)) el.style.setProperty(p, s);
    else if (k === 'on') for (const [e, f] of Object.entries(v as Handlers)) el.addEventListener(e, f as EventListener);
    else if (k === 'attrs') for (const [a, s] of Object.entries(v as Record<string, string | number>)) el.setAttribute(a, String(s));
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  if (tag === 'button' && !props.type) el.setAttribute('type', 'button');
  add(el, ...children);
  return el;
}
export function add(el: Element, ...children: Child[]): void {
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(typeof c === 'number' ? String(c) : c);
}

const SVG = 'http://www.w3.org/2000/svg';
export function s(tag: string, attrs: Record<string, string | number> = {}, ...children: SVGElement[]): SVGElement {
  const el = document.createElementNS(SVG, tag) as SVGElement;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  el.append(...children);
  return el;
}
const ICONS: Record<string, string> = {
  play: 'M6 4.5v11l9-5.5z', pause: 'M6.5 4.5v11M13.5 4.5v11', step: 'M5 5v10l7-5zM14.5 5v10',
  close: 'M5 5l10 10M15 5L5 15', menu: 'M3 6.5h14M3 13.5h14', follow: 'M10 3v3M10 14v3M3 10h3M14 10h3M10 7.2a2.8 2.8 0 100 5.6 2.8 2.8 0 000-5.6',
  prev: 'M12 5l-5 5 5 5', next: 'M8 5l5 5-5 5', up: 'M5 12l5-5 5 5', search: 'M9 4a5 5 0 100 10A5 5 0 009 4M12.8 12.8L16.5 16.5',
};
export function icon(name: string): SVGElement {
  const filled = name === 'play';
  return s('svg', { viewBox: '0 0 20 20', width: 18, height: 18, 'aria-hidden': 'true', class: 'icon' },
    s('path', { d: ICONS[name] ?? '', fill: filled || name === 'step' ? 'currentColor' : 'none', stroke: 'currentColor', 'stroke-width': 1.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
}

/** Write only when different: inspectors refresh many times a second and must not disturb selection or layout. */
export function text(el: Element, v: string | number): void {
  const t = String(v);
  const n = el.firstChild;
  if (n && n.nodeType === 3 && !n.nextSibling) { if ((n as Text).data !== t) (n as Text).data = t; } else if (n || t) el.textContent = t;
}
export function attr(el: Element, k: string, v: string | null): void {
  if (v === null) { if (el.hasAttribute(k)) el.removeAttribute(k); } else if (el.getAttribute(k) !== v) el.setAttribute(k, v);
}
export function css(el: HTMLElement | SVGElement, k: string, v: string): void { if (el.style.getPropertyValue(k) !== v) el.style.setProperty(k, v); }
export function show(el: HTMLElement, on: boolean): void { if (el.hidden === on) el.hidden = !on; }
export function clear(el: Element): void { el.replaceChildren(); }

export interface Row<T> { el: Element; update?: (item: T, index: number) => void }
const lists = new WeakMap<Element, Map<string | number, Row<unknown>>>();
/**
 * Keyed list diff. Rows keep their nodes, so scroll position, hover and focus survive updates.
 * `create` runs once per row: its `update` must read only the item it is given or live state, never locals of the caller.
 */
export function list<T>(parent: Element, items: readonly T[], key: (t: T, i: number) => string | number, create: (t: T) => Row<T>): void {
  let rows = lists.get(parent) as Map<string | number, Row<T>> | undefined;
  if (!rows) lists.set(parent, (rows = new Map()) as Map<string | number, Row<unknown>>);
  const focused = document.activeElement;
  const next = new Map<string | number, Row<T>>();
  let cursor = parent.firstElementChild;
  items.forEach((item, i) => {
    let k = key(item, i);
    while (next.has(k)) k = `${k}\u0000`;
    const row = rows.get(k) ?? create(item);
    next.set(k, row);
    rows.delete(k);
    row.update?.(item, i);
    if (row.el === cursor) cursor = cursor.nextElementSibling;
    else parent.insertBefore(row.el, cursor);
  });
  for (const r of rows.values()) r.el.remove();
  lists.set(parent, next as Map<string | number, Row<unknown>>);
  if (focused instanceof HTMLElement && focused !== document.activeElement && parent.contains(focused)) focused.focus({ preventScroll: true });
}

const queue = new Set<() => void>();
let raf = 0;
/** Run at most once on the next frame, however often it is asked for. */
export function schedule(fn: () => void): void {
  queue.add(fn);
  raf ||= requestAnimationFrame(() => {
    raf = 0;
    const run = [...queue];
    queue.clear();
    for (const f of run) f();
  });
}

/** Arrow keys walk a radio group, as they do in a native one. */
export function arrows(group: HTMLElement): void {
  group.addEventListener('keydown', (e) => {
    const d = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0;
    const all = [...group.querySelectorAll<HTMLElement>('[role=radio]')].filter((b) => !b.hidden), i = all.indexOf(e.target as HTMLElement);
    if (!d || i < 0) return;
    e.preventDefault(); e.stopPropagation();
    const next = all[(i + d + all.length) % all.length];
    next.click(); next.focus({ preventScroll: true });
  });
}

let ids = 0;
export const uid = (p: string): string => `${p}-${++ids}`;

export function button(label: string, onClick: () => void, cls = 'btn', extra: Props = {}): HTMLButtonElement {
  return h('button', { class: cls, ...extra, on: { click: onClick } }, label);
}
export function iconButton(name: string, label: string, onClick: () => void, cls = 'ib'): HTMLButtonElement {
  return h('button', { class: cls, title: label, attrs: { 'aria-label': label }, on: { click: onClick } }, icon(name));
}
