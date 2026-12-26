import type { PerspectiveCamera } from 'three';
import { Vector3 } from 'three';

const MAX = 32;

/** A handful of recycled text elements over the canvas. Text is set only when it changes. */
export class Labels {
  private root: HTMLDivElement;
  private pool: { el: HTMLDivElement; text: string; tone: string; on: boolean; big: boolean }[] = [];
  private used = 0;
  private boxes = new Float32Array(MAX * 4);
  private v = new Vector3();
  private w = 1; private h = 1;

  constructor(container: HTMLElement) {
    this.root = document.createElement('div');
    this.root.setAttribute('aria-hidden', 'true');
    this.root.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none;contain:strict;';
    container.appendChild(this.root);
  }
  resize(w: number, h: number): void { this.w = w; this.h = h; }
  begin(): void { this.used = 0; }
  /** Places a label above a world point unless it is off screen or would overprint one already placed. */
  put(cam: PerspectiveCamera, x: number, y: number, z: number, text: string, tone: string, alpha: number, big: boolean): void {
    if (this.used >= MAX) return;
    const v = this.v.set(x, y, z).project(cam);
    if (v.z > 1 || v.z < -1) return;
    const sx = (v.x * 0.5 + 0.5) * this.w, sy = (0.5 - v.y * 0.5) * this.h - (big ? 14 : 9);
    const hw = text.length * (big ? 3.8 : 3.4) + 5, hh = 8;
    if (sx < hw || sy < hh * 2 || sx > this.w - hw || sy > this.h) return;
    const b = this.boxes;
    for (let i = 0; i < this.used; i++) { const o = i * 4; if (Math.abs(b[o] - sx) < b[o + 2] + hw && Math.abs(b[o + 1] - sy) < b[o + 3] + hh) return; }
    const i = this.used++, o = i * 4;
    b[o] = sx; b[o + 1] = sy; b[o + 2] = hw; b[o + 3] = hh;
    let p = this.pool[i];
    if (!p) {
      const el = document.createElement('div');
      el.style.cssText = 'position:absolute;left:0;top:0;white-space:nowrap;font-family:"Geist Mono Variable",ui-monospace,monospace;letter-spacing:.02em;font-weight:500;text-shadow:0 0 2px #07080a,0 0 4px #07080a,0 0 9px #07080a;will-change:transform;';
      this.root.appendChild(el);
      p = this.pool[i] = { el, text: '', tone: '', on: true, big: !big };
    }
    if (p.text !== text) { p.text = text; p.el.textContent = text; }
    if (p.tone !== tone) { p.tone = tone; p.el.style.color = tone; }
    if (p.big !== big) { p.big = big; p.el.style.fontSize = big ? '12px' : '10.5px'; }
    if (!p.on) { p.on = true; p.el.style.display = ''; }
    p.el.style.opacity = alpha.toFixed(2);
    p.el.style.transform = `translate3d(${sx.toFixed(1)}px,${sy.toFixed(1)}px,0) translate(-50%,-100%)`;
  }
  end(): void { for (let i = this.used; i < this.pool.length; i++) { const p = this.pool[i]; if (p.on) { p.on = false; p.el.style.display = 'none'; } } }
  dispose(): void { this.root.remove(); }
}
