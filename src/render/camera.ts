import { PerspectiveCamera, Vector3 } from 'three';
import type { Relief } from './relief.ts';

const FOV = 30;
const MIN_PITCH = 0.12, MAX_PITCH = 1.5, MIN_DIST = 3.2;
const CLICK_PX = 6, CLICK_MS = 450;
const HOME_YAW = 0.62, HOME_PITCH = 0.62, TALL_YAW = 0.2, TALL_PITCH = 0.86;

interface Pose { x: number; y: number; z: number; yaw: number; pitch: number; dist: number }

/**
 * A camera on an invisible arm around a point on the ground. Input moves a goal; the pose eases
 * toward it exponentially, which gives inertia without a separate velocity state to go wrong.
 */
export class Rig {
  readonly cam = new PerspectiveCamera(FOV, 1, 0.1, 2000);
  readonly now: Pose = { x: 0, y: 0, z: 0, yaw: HOME_YAW, pitch: HOME_PITCH, dist: 130 };
  readonly goal: Pose = { x: 0, y: 0, z: 0, yaw: HOME_YAW, pitch: HOME_PITCH, dist: 130 };
  /** seconds of slower easing left after a programmatic move */
  private glide = 0;
  private pointers = new Map<number, { x: number; y: number }>();
  private downX = 0; private downY = 0; private downT = 0; private travelled = 0; private button = 0;
  private pinch = 0; private twist = 0; private midX = 0; private midY = 0;
  private keys = new Set<string>();
  private rect = { left: 0, top: 0, width: 1, height: 1 };
  private hit = new Vector3(); private ray = new Vector3(); private origin = new Vector3();
  private off: (() => void)[] = [];
  relief: Relief | null = null;
  /** Called when the person takes the camera, so that following can stop. */
  onPan: () => void = () => {};
  onClick: (x: number, y: number) => void = () => {};
  onMove: (x: number, y: number) => void = () => {};
  onLeave: () => void = () => {};
  dragging = false;
  private inset = [0, 0, 0, 0];
  private freeW = 1; private freeH = 1;
  /** still at the opening view: resizing the window may re-frame it */
  private atHome = true;

  constructor(private el: HTMLCanvasElement, private reduced: boolean) {
    const on = <K extends keyof HTMLElementEventMap>(t: K, f: (e: HTMLElementEventMap[K]) => void, o?: AddEventListenerOptions): void => {
      el.addEventListener(t, f, o);
      this.off.push(() => el.removeEventListener(t, f, o));
    };
    on('pointerdown', (e) => this.down(e));
    on('pointermove', (e) => this.move(e));
    on('pointerup', (e) => this.up(e, true));
    on('pointercancel', (e) => this.up(e, false));
    on('pointerleave', () => { if (!this.pointers.size) this.onLeave(); });
    on('wheel', (e) => this.wheel(e), { passive: false });
    on('contextmenu', (e) => e.preventDefault());
    on('keydown', (e) => this.key(e));
    on('keyup', (e) => this.keys.delete(e.code));
    on('blur', () => this.keys.clear());
    on('dblclick', (e) => { const p = this.local(e.clientX, e.clientY); const h = this.ground(p.x, p.y); if (h) { this.onPan(); this.fly({ x: h.x, z: h.z, dist: Math.max(MIN_DIST * 3, this.goal.dist * 0.45) }); } });
  }

  resize(w: number, h: number): void { this.rect.width = w; this.rect.height = h; this.frame(); }
  setInsets(l: number, t: number, r: number, b: number): void {
    if (this.inset.every((v, i) => v === [l, t, r, b][i])) return;
    this.inset = [l, t, r, b];
    this.frame();
  }
  private frame(): void {
    const { width: w, height: h } = this.rect, [l, t, r, b] = this.inset;
    this.freeW = Math.max(w * 0.3, w - l - r); this.freeH = Math.max(h * 0.3, h - t - b);
    this.cam.aspect = w / h;
    this.cam.setViewOffset(w, h, (r - l) / 2, (b - t) / 2, w, h);
    if (this.atHome && this.relief) this.home(false);
  }
  /** Client → canvas-relative css pixels. */
  local(cx: number, cy: number): { x: number; y: number } { const r = this.el.getBoundingClientRect(); return { x: cx - r.left, y: cy - r.top }; }

  setRelief(r: Relief): void {
    const first = !this.relief;
    const changed = !this.relief || this.relief.size !== r.size;
    this.relief = r;
    if (changed) this.home(!first);
  }
  private homeDist(): number {
    const n = this.relief?.size ?? 96, tall = this.freeW < this.freeH * 0.85;
    // the model must fit across and down whatever part of the screen is free
    const half = Math.tan((FOV * Math.PI) / 360), fx = (half * this.freeW) / this.rect.height, fy = (half * this.freeH) / this.rect.height;
    return Math.max((n * (tall ? 0.64 : 0.74)) / fx, (n * 0.58) / fy);
  }
  home(smooth = true): void {
    const g = this.goal;
    // perspective enlarges the near corner; a pivot a little toward the viewer balances the frame
    const lean = (this.relief?.size ?? 96) * 0.045, tall = this.freeW < this.freeH * 0.85;
    // on an upright screen the model turns nearly square-on and tips up, which fills the height it has
    const yaw = tall ? TALL_YAW : HOME_YAW;
    g.x = Math.sin(yaw) * lean; g.z = Math.cos(yaw) * lean; g.yaw = nearest(yaw, this.now.yaw); g.pitch = tall ? TALL_PITCH : HOME_PITCH; g.dist = this.homeDist();
    g.y = this.anchor(g.x, g.z);
    this.atHome = true;
    if (smooth && !this.reduced) this.glide = 1.6; else Object.assign(this.now, g);
  }
  /** Ease to a place without changing what is not mentioned. */
  fly(to: Partial<Pose>): void {
    Object.assign(this.goal, to);
    this.clampGoal();
    this.goal.y = this.anchor(this.goal.x, this.goal.z);
    if (this.reduced) Object.assign(this.now, this.goal); else this.glide = 1.4;
  }
  /** Keep the arm attached to something that moves. */
  hold(x: number, z: number): void { this.goal.x = x; this.goal.z = z; this.goal.y = this.anchor(x, z); }

  private anchor(x: number, z: number): number {
    if (!this.relief) return 0;
    // far away the pivot ignores relief, so that panning over mountains does not bob
    const near = 1 - Math.min(1, Math.max(0, (this.goal.dist - 25) / 60));
    return this.relief.surface(x, z) * near + 0.4;
  }
  private clampGoal(): void {
    this.atHome = false;
    const g = this.goal, h = (this.relief?.half ?? 48);
    g.x = Math.max(-h, Math.min(h, g.x)); g.z = Math.max(-h, Math.min(h, g.z));
    g.pitch = Math.max(MIN_PITCH, Math.min(MAX_PITCH, g.pitch));
    g.dist = Math.max(MIN_DIST, Math.min(this.homeDist() * 1.6, g.dist));
  }

  /** Ground point under a canvas pixel, or null. */
  ground(px: number, py: number): Vector3 | null {
    if (!this.relief) return null;
    this.rayAt(px, py);
    const { origin: o, ray: d } = this;
    const t = this.relief.raycast(o.x, o.y, o.z, d.x, d.y, d.z);
    return t < 0 ? null : this.hit.copy(d).multiplyScalar(t).add(o);
  }
  private rayAt(px: number, py: number): void {
    this.origin.setFromMatrixPosition(this.cam.matrixWorld);
    this.ray.set((px / this.rect.width) * 2 - 1, -(py / this.rect.height) * 2 + 1, 0.5).unproject(this.cam).sub(this.origin).normalize();
  }
  /** Where the ray meets the pivot's horizontal plane; used for panning, where relief would make the ground slip. */
  private plane(px: number, py: number, out: Vector3): boolean {
    this.rayAt(px, py);
    if (this.ray.y > -0.02) return false;
    out.copy(this.ray).multiplyScalar((this.now.y - this.origin.y) / this.ray.y).add(this.origin);
    return true;
  }
  private pan(dx: number, dy: number): void {
    // metres per pixel at the pivot, foreshortened by the view angle
    const k = (2 * this.goal.dist * Math.tan((FOV * Math.PI) / 360)) / this.rect.height;
    const s = Math.sin(this.now.yaw), c = Math.cos(this.now.yaw), f = 1 / Math.max(0.35, Math.sin(this.now.pitch));
    this.goal.x -= (dx * c + dy * s * f) * k; this.goal.z -= (-dx * s + dy * c * f) * k;
    this.clampGoal(); this.goal.y = this.anchor(this.goal.x, this.goal.z);
    this.glide = 0;
    this.onPan();
  }
  private orbit(dx: number, dy: number): void { this.goal.yaw -= dx * 0.0052; this.goal.pitch += dy * 0.0042; this.clampGoal(); }
  /** Zoom by a factor, keeping the ground under (px,py) in place. */
  private zoom(f: number, px: number, py: number): void {
    const g = this.goal, before = g.dist;
    g.dist *= f; this.clampGoal();
    const k = 1 - g.dist / before;
    if (k !== 0 && this.plane(px, py, this.hit)) {
      // zooming out slides back toward the middle of the model rather than away from the cursor
      if (k > 0) { g.x += (this.hit.x - this.now.x) * k; g.z += (this.hit.z - this.now.z) * k; }
      else { const b = Math.min(1, -k * 0.6); g.x -= g.x * b; g.z -= g.z * b; }
      this.clampGoal();
    }
    g.y = this.anchor(g.x, g.z);
    this.glide = 0;
  }

  private down(e: PointerEvent): void {
    this.el.focus({ preventScroll: true });
    try { this.el.setPointerCapture(e.pointerId); } catch { /* synthetic pointers cannot be captured */ }
    const p = this.local(e.clientX, e.clientY);
    this.pointers.set(e.pointerId, p);
    if (this.pointers.size === 1) {
      this.downX = p.x; this.downY = p.y; this.downT = e.timeStamp; this.travelled = 0; this.button = e.button;
    } else { this.travelled = 1e9; this.gesture(true); }
  }
  private move(e: PointerEvent): void {
    const p = this.local(e.clientX, e.clientY), q = this.pointers.get(e.pointerId);
    if (!q) { if (e.pointerType !== 'touch') this.onMove(p.x, p.y); return; }
    const dx = p.x - q.x, dy = p.y - q.y;
    q.x = p.x; q.y = p.y;
    if (this.pointers.size > 1) { this.gesture(false); return; }
    this.travelled = Math.max(this.travelled, Math.hypot(p.x - this.downX, p.y - this.downY));
    if (this.travelled < CLICK_PX) return;
    if (!this.dragging) { this.dragging = true; this.onLeave(); }
    if (this.button === 2 || this.button === 1 || e.shiftKey) this.pan(dx, dy); else this.orbit(dx, dy);
  }
  private up(e: PointerEvent, ok: boolean): void {
    if (!this.pointers.delete(e.pointerId)) return;
    if (this.pointers.size === 0) {
      this.dragging = false;
      if (ok && this.travelled < CLICK_PX && e.timeStamp - this.downT < CLICK_MS && this.button === 0) this.onClick(this.downX, this.downY);
    } else if (this.pointers.size > 1) this.gesture(true);
    // one finger left of two: it goes on orbiting, but can no longer become a tap
  }
  private gesture(begin: boolean): void {
    let ax = 0, ay = 0, bx = 0, by = 0, i = 0;
    for (const p of this.pointers.values()) { if (i === 0) { ax = p.x; ay = p.y; } else if (i === 1) { bx = p.x; by = p.y; } i++; }
    const d = Math.max(20, Math.hypot(bx - ax, by - ay)), a = Math.atan2(by - ay, bx - ax), mx = (ax + bx) / 2, my = (ay + by) / 2;
    if (!begin) {
      this.zoom(this.pinch / d, mx, my);
      let t = a - this.twist; if (t > Math.PI) t -= 2 * Math.PI; else if (t < -Math.PI) t += 2 * Math.PI;
      this.goal.yaw += t;
      if (Math.hypot(mx - this.midX, my - this.midY) > 0.5) this.pan(mx - this.midX, my - this.midY);
    }
    this.pinch = d; this.twist = a; this.midX = mx; this.midY = my;
  }
  private wheel(e: WheelEvent): void {
    e.preventDefault();
    const p = this.local(e.clientX, e.clientY);
    const unit = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? 400 : 1;
    const d = Math.max(-240, Math.min(240, e.deltaY * unit));
    this.zoom(Math.exp(d * (e.ctrlKey ? 0.009 : 0.0014)), p.x, p.y); // ctrl+wheel is a trackpad pinch
  }
  private key(e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (HELD.has(e.code)) { this.keys.add(e.code); e.preventDefault(); } else if (e.code === 'Home') { this.onPan(); this.home(); e.preventDefault(); }
  }

  update(dt: number): void {
    const k = this.keys;
    if (k.size) {
      const has = (a: string, b: string): number => (k.has(a) || k.has(b) ? 1 : 0), v = this.rect.height * 0.75 * dt;
      const px = has('KeyA', 'ArrowLeft') - has('KeyD', 'ArrowRight'), py = has('KeyW', 'ArrowUp') - has('KeyS', 'ArrowDown');
      if (px || py) this.pan(px * v, py * v);
      const r = has('KeyQ', 'KeyQ') - has('KeyE', 'KeyE');
      if (r) { this.goal.yaw += r * dt * 1.5; this.atHome = false; }
      const p = has('KeyR', 'KeyR') - has('KeyF', 'KeyF');
      if (p) { this.goal.pitch += p * dt; this.clampGoal(); }
      const z = has('Minus', 'NumpadSubtract') - has('Equal', 'NumpadAdd');
      if (z) this.zoom(Math.exp(z * dt * 1.6), this.rect.width / 2, this.rect.height / 2);
    }
    const n = this.now, g = this.goal;
    this.glide = Math.max(0, this.glide - dt);
    const f = this.reduced ? 1 : 1 - Math.exp(-dt * (this.glide > 0 ? 3.4 : 11));
    n.x += (g.x - n.x) * f; n.y += (g.y - n.y) * f; n.z += (g.z - n.z) * f;
    n.yaw += (g.yaw - n.yaw) * f; n.pitch += (g.pitch - n.pitch) * f;
    n.dist *= Math.pow(g.dist / n.dist, f); // zoom is multiplicative, so it eases in ratios

    const c = Math.cos(n.pitch), cam = this.cam;
    let x = n.x + Math.sin(n.yaw) * c * n.dist, y = n.y + Math.sin(n.pitch) * n.dist, z = n.z + Math.cos(n.yaw) * c * n.dist;
    if (this.relief && Math.abs(x) < this.relief.half + 1 && Math.abs(z) < this.relief.half + 1) y = Math.max(y, this.relief.surface(x, z) + 0.9);
    cam.position.set(x, y, z);
    cam.lookAt(n.x, n.y, n.z);
    const near = Math.max(0.05, n.dist * 0.015), far = n.dist + (this.relief?.size ?? 96) * 5;
    if (Math.abs(near / cam.near - 1) > 0.05 || Math.abs(far / cam.far - 1) > 0.05) { cam.near = near; cam.far = far; cam.updateProjectionMatrix(); }
    cam.updateMatrixWorld();
  }
  dispose(): void { for (const f of this.off) f(); }
}
const HELD = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'KeyR', 'KeyF', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Minus', 'Equal', 'NumpadAdd', 'NumpadSubtract']);
const nearest = (a: number, to: number): number => a + Math.round((to - a) / (2 * Math.PI)) * 2 * Math.PI;
