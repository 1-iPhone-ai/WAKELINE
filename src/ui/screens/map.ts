/** Full map: north-up, with areas, your squad, squad marks and the safe circle. */
import type { UiFrame } from '../../app/contracts';
import { squadStyle } from '../../config/teams';
import type { Sim } from '../../sim/sim';
import type { Actor, PingMarkKind } from '../../sim/types';
import { h, setClass, setText } from '../dom';
import { codeLabel, fillKeycap, isPad } from '../glyphs';
import { MapImageCache } from '../mapdraw';
import type { MapImage } from '../mapdraw';
import { button } from '../widgets';
import type { ScreenView, UiContext } from './types';

const PING_COLORS: Partial<Record<PingMarkKind, string>> = { enemy: '#ff6a3d', danger: '#ff4d4d', item: '#ffd23f' };

const images = new MapImageCache();

/** Boxes already covered by icons and text (x0, y0, x1, y1), so crowded maps stay readable. */
const taken: number[] = [];

function free(x0: number, y0: number, x1: number, y1: number): boolean {
  for (let i = 0; i < taken.length; i += 4) {
    if (x0 < taken[i + 2]! && x1 > taken[i]! && y0 < taken[i + 3]! && y1 > taken[i + 1]!) return false;
  }
  return true;
}

function setFont(g: CanvasRenderingContext2D, size: number): void {
  g.font = `600 ${size}px "Bahnschrift SemiCondensed", "Roboto Condensed", "Arial Narrow", system-ui, sans-serif`;
}

function label(g: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, color: string): void {
  setFont(g, size);
  const half = g.measureText(text).width / 2;
  taken.push(x - half, y - size / 2, x + half, y + size / 2);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineWidth = Math.max(3, size / 4);
  g.lineJoin = 'round';
  g.strokeStyle = 'rgba(5,9,16,.85)';
  g.strokeText(text, x, y);
  g.fillStyle = color;
  g.fillText(text, x, y);
}

/** An up-pointing arrow rotated to the actor's heading. */
function arrow(g: CanvasRenderingContext2D, x: number, y: number, yaw: number, size: number, color: string): void {
  g.save();
  g.translate(x, y);
  g.rotate(-yaw);
  g.beginPath();
  g.moveTo(0, -size);
  g.lineTo(size * 0.75, size * 0.8);
  g.lineTo(0, size * 0.4);
  g.lineTo(-size * 0.75, size * 0.8);
  g.closePath();
  g.fillStyle = color;
  g.strokeStyle = 'rgba(0,0,0,.8)';
  g.lineWidth = 2;
  g.stroke();
  g.fill();
  g.restore();
}

export function drawFullMap(g: CanvasRenderingContext2D, image: MapImage, sim: Sim, me: Actor, w: number, h_: number, scale: number): void {
  g.clearRect(0, 0, w, h_);
  const k = Math.min(w / image.width, h_ / image.depth);
  const ox = (w - image.width * k) / 2;
  const oy = (h_ - image.depth * k) / 2;
  const px = (x: number) => ox + (x - image.minX) * k;
  const pz = (z: number) => oy + (z - image.minZ) * k;
  g.drawImage(image.canvas, ox, oy, image.width * k, image.depth * k);

  const zone = sim.zone;
  if (zone?.active) {
    g.save();
    g.beginPath();
    g.rect(ox, oy, image.width * k, image.depth * k);
    g.arc(px(zone.current.x), pz(zone.current.z), Math.max(0, zone.current.r * k), 0, Math.PI * 2, true);
    g.fillStyle = 'rgba(238,228,210,.22)';
    g.fill('evenodd');
    g.restore();
    g.beginPath();
    g.arc(px(zone.current.x), pz(zone.current.z), Math.max(0, zone.current.r * k), 0, Math.PI * 2);
    g.strokeStyle = '#f2ece0';
    g.lineWidth = 2.5 * scale;
    g.stroke();
    if (zone.next.r !== zone.current.r || zone.next.x !== zone.current.x || zone.next.z !== zone.current.z) {
      g.beginPath();
      g.arc(px(zone.next.x), pz(zone.next.z), Math.max(0, zone.next.r * k), 0, Math.PI * 2);
      g.setLineDash([8 * scale, 6 * scale]);
      g.strokeStyle = '#f2a93b';
      g.stroke();
      g.setLineDash([]);
    }
  }

  taken.length = 0;
  // Squad positions and marks come first: place names give way to them, never the other way.
  for (const a of sim.actors) {
    if (a.squad !== me.squad || a.life === 'out') continue;
    const x = px(a.pos.x);
    const y = pz(a.pos.z);
    taken.push(x - 9 * scale, y - 9 * scale, x + 9 * scale, y + 9 * scale);
    if (a.id !== me.id) taken.push(x - 20 * scale, y + 10 * scale, x + 20 * scale, y + 22 * scale);
  }
  for (const p of sim.pings) {
    if (p.squad === me.squad) taken.push(px(p.pos.x) - 8 * scale, pz(p.pos.z) - 8 * scale, px(p.pos.x) + 8 * scale, pz(p.pos.z) + 8 * scale);
  }
  for (const area of sim.map.areas) label(g, area.name.toUpperCase(), px(area.center.x), pz(area.center.z), 13 * scale, 'rgba(242,236,224,.86)');
  const size = 11 * scale;
  for (const mk of sim.map.markers) {
    const x = px(mk.pos.x);
    const y = pz(mk.pos.z);
    g.fillStyle = mk.color ?? '#f2a93b';
    g.fillRect(x - 2.5 * scale, y - 2.5 * scale, 5 * scale, 5 * scale);
    // Signs carry a hint on a second line; the map only needs the name, and only where it fits.
    const name = mk.text.split('\n', 1)[0]!;
    setFont(g, size);
    const half = g.measureText(name).width / 2 + 2 * scale;
    const cx = Math.min(ox + image.width * k - half, Math.max(ox + half, x));
    for (const dy of [-10, 11]) {
      const cy = y + dy * scale;
      if (!free(cx - half, cy - size / 2, cx + half, cy + size / 2)) continue;
      label(g, name, cx, cy, size, mk.color ?? '#f2ce8b');
      break;
    }
  }

  for (const p of sim.pings) {
    if (p.squad !== me.squad) continue;
    const x = px(p.pos.x);
    const y = pz(p.pos.z);
    const s = 7 * scale;
    g.beginPath();
    if (p.kind === 'enemy' || p.kind === 'danger') {
      g.moveTo(x, y + s);
      g.lineTo(x - s, y - s * 0.8);
      g.lineTo(x + s, y - s * 0.8);
      g.closePath();
    } else if (p.kind === 'route') {
      g.moveTo(x - s, y - s * 0.6);
      g.lineTo(x, y + s * 0.4);
      g.lineTo(x + s, y - s * 0.6);
    } else g.rect(x - s * 0.8, y - s * 0.8, s * 1.6, s * 1.6);
    g.lineWidth = 3 * scale;
    g.strokeStyle = PING_COLORS[p.kind] ?? '#38e0c0';
    g.stroke();
  }

  const style = squadStyle(me.squad, me.squad);
  for (const a of sim.actors) {
    if (a.squad !== me.squad || a.life === 'out') continue;
    const x = px(a.pos.x);
    const y = pz(a.pos.z);
    if (a.life === 'downed') {
      g.fillStyle = '#ff5a4f';
      const s = 7 * scale;
      g.fillRect(x - s, y - s / 3, s * 2, (s * 2) / 3);
      g.fillRect(x - s / 3, y - s, (s * 2) / 3, s * 2);
    } else arrow(g, x, y, a.yaw, (a.id === me.id ? 10 : 8) * scale, a.id === me.id ? '#ffffff' : style.color);
    if (a.id !== me.id) label(g, a.name, x, y + 16 * scale, 12 * scale, a.life === 'downed' ? '#ff8b82' : '#8ff6e2');
  }

  label(g, 'N', ox + 16 * scale, oy + 16 * scale, 16 * scale, '#f2ece0');
}

export function mapScreen(ctx: UiContext): ScreenView {
  const canvas = h('canvas', 'wl-map-canvas');
  const title = h('h2', 'wl-map-title', 'Map');
  const sub = h('span', 'wl-map-sub');
  const closeKey = h('kbd', 'wl-key');
  const close = button(ctx.nav, [h('span', '', 'Close map')], () => ctx.closeOverlay(), 'wl-small');
  const head = h('div', 'wl-map-head', title, sub, h('span', 'wl-hint', closeKey), close);
  head.dataset.navrow = '';
  const warning = h('p', 'wl-map-warning wl-off', 'Under fire!');
  warning.setAttribute('role', 'alert');
  const legend = h(
    'div',
    'wl-map-legend',
    h('span', 'wl-legend-you', 'You'),
    h('span', 'wl-legend-squad', 'Squad'),
    h('span', 'wl-legend-zone', 'Safe circle'),
    h('span', 'wl-legend-next', 'Next circle'),
  );
  const frameEl = h('div', 'wl-card wl-map-frame', head, canvas, legend, warning);
  const el = h('section', 'wl-screen wl-dim wl-mapview', h('div', 'wl-screen-center', frameEl));
  el.setAttribute('aria-label', 'Map');

  let lastDraw = 0;
  let cssW = 0;
  let cssH = 0;
  const update = (frame: UiFrame) => {
    // On a controller the map button doubles as menu navigation, so Back closes.
    const device = ctx.glyphs.device;
    fillKeycap(closeKey, isPad(device) ? codeLabel('B1', device) : ctx.glyphs.get('map'), device);
    const sim = frame.sim;
    const me = sim && frame.view ? sim.actor(frame.view.actorId) : undefined;
    if (!sim || !me) return;
    setText(title, sim.map.name);
    const squads = new Set<number>();
    for (const a of sim.actors) if (a.life !== 'out') squads.add(a.squad);
    const left = frame.hud?.squadsLeft ?? squads.size;
    setText(sub, sim.rules.id === 'range' ? 'Training course' : `${left} ${left === 1 ? 'squad' : 'squads'} left`);
    setClass(warning, 'wl-off', sim.time - me.lastHurtAt > 1.2);
    const now = performance.now();
    if (now - lastDraw < 90) return;
    lastDraw = now;
    const settings = ctx.deps.store.settings;
    setClass(legend, 'wl-no-zone', !sim.zone?.active);
    const image = images.get(sim.map, 8, settings.access.highContrast);
    const aspect = image.width / Math.max(1, image.depth);
    const maxW = Math.max(320, window.innerWidth * 0.66);
    const maxH = Math.max(240, window.innerHeight - 190 * settings.access.uiScale);
    const wantW = Math.round(Math.min(maxW, maxH * aspect));
    const wantH = Math.round(wantW / aspect);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (wantW !== cssW || wantH !== cssH || canvas.width !== Math.round(wantW * dpr)) {
      cssW = wantW;
      cssH = wantH;
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${cssH}px`;
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
    }
    const g = canvas.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawFullMap(g, image, sim, me, cssW, cssH, settings.access.uiScale);
  };
  const initialFrame = ctx.frame();
  if (initialFrame) queueMicrotask(() => update(initialFrame));

  return {
    el,
    initial: () => close,
    update,
    intent: (i) => {
      if (i === 'map' || i === 'back' || i === 'pause') {
        ctx.closeOverlay();
        return true;
      }
      if (i === 'inventory') {
        ctx.show('inventory');
        return true;
      }
      return false;
    },
  };
}
