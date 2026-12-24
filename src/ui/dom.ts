/**
 * Small DOM helpers. The setters remember the last value written to a node, so per-frame HUD
 * updates only touch the DOM when something actually changed.
 */

type Child = Node | string | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, ...children: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const c of children) if (c !== null && c !== undefined && c !== false) e.append(c);
  return e;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** An inline SVG built from static, locally authored markup. */
export function svg(markup: string, viewBox: string, cls?: string): SVGSVGElement {
  const s = document.createElementNS(SVG_NS, 'svg');
  s.setAttribute('viewBox', viewBox);
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('focusable', 'false');
  if (cls) s.setAttribute('class', cls);
  s.innerHTML = markup;
  return s;
}

interface Written {
  text?: string;
  styles?: Map<string, string>;
  attrs?: Map<string, string>;
}

const written = new WeakMap<Node, Written>();

function cacheOf(n: Node): Written {
  let w = written.get(n);
  if (!w) {
    w = {};
    written.set(n, w);
  }
  return w;
}

export function setText(n: Node, value: string): void {
  const w = cacheOf(n);
  if (w.text === value) return;
  w.text = value;
  n.textContent = value;
}

/** Set a CSS property or custom property (`--x`). */
export function setStyle(e: HTMLElement | SVGElement, prop: string, value: string): void {
  const w = cacheOf(e);
  const styles = (w.styles ??= new Map());
  if (styles.get(prop) === value) return;
  styles.set(prop, value);
  e.style.setProperty(prop, value);
}

export function setAttr(e: Element, name: string, value: string): void {
  const w = cacheOf(e);
  const attrs = (w.attrs ??= new Map());
  if (attrs.get(name) === value) return;
  attrs.set(name, value);
  e.setAttribute(name, value);
}

export function setClass(e: Element, name: string, on: boolean): void {
  if (e.classList.contains(name) !== on) e.classList.toggle(name, on);
}

/** Hide with the shared utility class (keeps layout code and tests simple). */
export function setShown(e: Element, on: boolean): void {
  setClass(e, 'wl-off', !on);
}

export function clearChildren(e: Element): void {
  while (e.firstChild) e.removeChild(e.firstChild);
}

/** Restart a one-shot CSS-independent animation; older runs on the element are cancelled. */
export function pulse(e: Element, frames: Keyframe[], ms: number, easing = 'ease-out'): Animation | null {
  if (typeof (e as HTMLElement).animate !== 'function') return null;
  for (const a of e.getAnimations()) a.cancel();
  return e.animate(frames, { duration: ms, easing });
}

export const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** m:ss for timers. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds - 1e-6));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
