/**
 * Full map: north-up, with areas, your squad, squad marks and the safe circle. In Trios also the
 * launch rail, stations, your squad's flight logs and, during the drop, a cursor to mark a landing
 * with the mouse, the arrows or the left stick.
 */
import type { UiFrame, UiIntent } from '../../app/contracts';
import { clamp, hdistance } from '../../core/math';
import type { Sim } from '../../sim/sim';
import type { Actor, PingMarkKind } from '../../sim/types';
import { clock, h, setClass, setText } from '../dom';
import { codeLabel, fillKeycap, isPad, keycap } from '../glyphs';
import { fitMap, MapImageCache } from '../mapdraw';
import type { MapFit, MapImage } from '../mapdraw';
import { beyondGlide, glideArea, panelSquad, signalledCalls, squadLogs, squadsAlive, zoneLine, zoneStatus } from '../match-info';
import { button } from '../widgets';
import type { ScreenView, UiContext } from './types';

const PING_COLORS: Partial<Record<PingMarkKind, string>> = { enemy: '#ff6a3d', danger: '#ff4d4d', item: '#ffd23f' };
const STATION = '#ffb83d';
const LOG = '#ff8a2a';
/** A full stick push crosses the map in about this many seconds. */
const CURSOR_CROSSING = 2.4;
/** Meters per arrow or D-pad press on a map this wide or narrower; wider maps step further. */
const CURSOR_STEP = 8;
const STEP_SPAN = 550;
const STEPS: Partial<Record<UiIntent, [number, number]>> = { navUp: [0, -1], navDown: [0, 1], navLeft: [-1, 0], navRight: [1, 0] };

interface Point {
  x: number;
  z: number;
}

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

function label(g: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, color: string, plate = false): void {
  setFont(g, size);
  const half = g.measureText(text).width / 2;
  taken.push(x - half, y - size / 2, x + half, y + size / 2);
  if (plate) {
    // Something that moves over other names needs its own ground to stay readable.
    g.fillStyle = 'rgba(5,9,16,.92)';
    g.fillRect(x - half - size / 2, y - size * 0.8, half * 2 + size, size * 1.6);
  }
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineWidth = Math.max(3, size / 4);
  g.lineJoin = 'round';
  g.strokeStyle = 'rgba(5,9,16,.85)';
  g.strokeText(text, x, y);
  g.fillStyle = color;
  g.fillText(text, x, y);
}

/** The first of these places where the text would cover nothing already there, else the first. Takes it. */
function claim(g: CanvasRenderingContext2D, text: string, size: number, spots: readonly (readonly [number, number])[]): [number, number] {
  setFont(g, size);
  const half = g.measureText(text).width / 2;
  const [x, y] = spots.find(([cx, cy]) => free(cx - half, cy - size / 2, cx + half, cy + size / 2)) ?? spots[0]!;
  taken.push(x - half, y - size / 2, x + half, y + size / 2);
  return [x, y];
}

/**
 * Where a flight log's name goes: the first spot round its diamond that covers no icon or name,
 * such as a station it lies beside, kept inside `minX..maxX`. The spot is then taken.
 */
function logSpot(g: CanvasRenderingContext2D, text: string, x: number, y: number, carried: boolean, size: number, scale: number, minX: number, maxX: number): [number, number] {
  setFont(g, size);
  const half = g.measureText(text).width / 2;
  const side = half + 10 * scale;
  const offsets = carried
    ? [[0, -13 * scale], [side, 0], [-side, 0], [0, -26 * scale]]
    : [[0, 15 * scale], [0, -14 * scale], [side, 0], [-side, 0], [0, 28 * scale], [0, -27 * scale]];
  return claim(g, text, size, offsets.map(([dx, dy]): [number, number] => [clamp(x + dx!, minX + half, maxX - half), y + dy!]));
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

/** The edge of the ground a drop can still be steered to: a circle, or one drawn out along the rail. */
function drawGlide(g: CanvasRenderingContext2D, fit: MapFit, sim: Sim, me: Actor, scale: number): void {
  const area = glideArea(sim, me);
  if (!area) return;
  const ax = fit.px(area.from.x);
  const ay = fit.pz(area.from.z);
  const bx = fit.px(area.to.x);
  const by = fit.pz(area.to.z);
  const r = area.radius * fit.k;
  const angle = Math.atan2(by - ay, bx - ax);
  g.beginPath();
  g.arc(bx, by, r, angle - Math.PI / 2, angle + Math.PI / 2);
  g.arc(ax, ay, r, angle + Math.PI / 2, angle + (Math.PI * 3) / 2);
  g.closePath();
  g.setLineDash([3 * scale, 5 * scale]);
  g.strokeStyle = 'rgba(56,224,192,.85)';
  g.lineWidth = 2 * scale;
  g.stroke();
  g.setLineDash([]);
}

/** The moving drop line, with chevrons pointing the way it travels. */
function drawRail(g: CanvasRenderingContext2D, fit: MapFit, sim: Sim, scale: number): void {
  const rail = sim.rail;
  if (!rail) return;
  const ax = fit.px(rail.a.x);
  const ay = fit.pz(rail.a.z);
  const bx = fit.px(rail.b.x);
  const by = fit.pz(rail.b.z);
  g.beginPath();
  g.moveTo(ax, ay);
  g.lineTo(bx, by);
  g.strokeStyle = 'rgba(5,9,16,.7)';
  g.lineWidth = 5 * scale;
  g.stroke();
  g.setLineDash([10 * scale, 7 * scale]);
  g.strokeStyle = '#8ff6ff';
  g.lineWidth = 2.5 * scale;
  g.stroke();
  g.setLineDash([]);
  const length = Math.hypot(bx - ax, by - ay);
  const angle = Math.atan2(by - ay, bx - ax);
  for (let at = 26 * scale; at < length; at += 52 * scale) {
    g.save();
    g.translate(ax + Math.cos(angle) * at, ay + Math.sin(angle) * at);
    g.rotate(angle);
    g.beginPath();
    g.moveTo(-4 * scale, -6 * scale);
    g.lineTo(3 * scale, 0);
    g.lineTo(-4 * scale, 6 * scale);
    g.strokeStyle = '#e9fffb';
    g.lineWidth = 2.5 * scale;
    g.stroke();
    g.restore();
  }
}

/** A mast with signal arcs; a ring while somebody is calling a teammate back there. */
function drawStation(g: CanvasRenderingContext2D, x: number, y: number, s: number, active: boolean): void {
  g.save();
  g.translate(x, y);
  g.lineCap = 'round';
  for (const [color, width] of [['rgba(5,9,16,.85)', s * 0.55], [STATION, s * 0.24]] as const) {
    g.strokeStyle = color;
    g.lineWidth = width;
    g.beginPath();
    g.moveTo(0, -s * 0.3);
    g.lineTo(0, s * 0.9);
    g.moveTo(-s * 0.55, s * 0.9);
    g.lineTo(s * 0.55, s * 0.9);
    g.stroke();
    g.beginPath();
    g.arc(0, -s * 0.45, s * 0.75, -0.75, 0.75);
    g.stroke();
    g.beginPath();
    g.arc(0, -s * 0.45, s * 0.75, Math.PI - 0.75, Math.PI + 0.75);
    g.stroke();
  }
  g.beginPath();
  g.arc(0, -s * 0.45, s * 0.3, 0, Math.PI * 2);
  g.fillStyle = STATION;
  g.fill();
  if (active) {
    g.beginPath();
    g.arc(0, 0, s * 2, 0, Math.PI * 2);
    g.setLineDash([s * 0.6, s * 0.4]);
    g.strokeStyle = STATION;
    g.lineWidth = s * 0.3;
    g.stroke();
    g.setLineDash([]);
  }
  g.restore();
}

function diamond(g: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string): void {
  g.beginPath();
  g.moveTo(x, y - r);
  g.lineTo(x + r, y);
  g.lineTo(x, y + r);
  g.lineTo(x - r, y);
  g.closePath();
  g.strokeStyle = 'rgba(5,9,16,.9)';
  g.lineWidth = r * 0.45;
  g.stroke();
  g.fillStyle = fill;
  g.fill();
}

function drawCursor(g: CanvasRenderingContext2D, x: number, y: number, scale: number): void {
  const r = 9 * scale;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
    g.moveTo(x + dx * r * 0.6, y + dy * r * 0.6);
    g.lineTo(x + dx * r * 1.8, y + dy * r * 1.8);
  }
  g.strokeStyle = 'rgba(5,9,16,.85)';
  g.lineWidth = 4.5 * scale;
  g.stroke();
  g.strokeStyle = '#ffffff';
  g.lineWidth = 2 * scale;
  g.stroke();
}

export function drawFullMap(g: CanvasRenderingContext2D, image: MapImage, sim: Sim, me: Actor, w: number, h_: number, scale: number, cursor: Point | null = null): void {
  g.clearRect(0, 0, w, h_);
  const fit = fitMap(image, w, h_);
  const { k, ox, oy, px, pz } = fit;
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

  // Which way to travel: from you to the nearest edge of the next circle.
  if (zone?.active && me.life !== 'out' && !me.dive) {
    const out = hdistance(me.pos, { x: zone.next.x, y: me.pos.y, z: zone.next.z }) - zone.next.r;
    if (out > 2) {
      const t = out / (out + zone.next.r);
      g.beginPath();
      g.moveTo(px(me.pos.x), pz(me.pos.z));
      g.lineTo(px(me.pos.x + (zone.next.x - me.pos.x) * t), pz(me.pos.z + (zone.next.z - me.pos.z) * t));
      g.setLineDash([4 * scale, 5 * scale]);
      g.strokeStyle = '#f2a93b';
      g.lineWidth = 2 * scale;
      g.stroke();
      g.setLineDash([]);
    }
  }

  drawGlide(g, fit, sim, me, scale);
  drawRail(g, fit, sim, scale);
  const calling = new Set(signalledCalls(sim, me).map((c) => c.station!.id));
  const logs = squadLogs(sim, me.squad);

  taken.length = 0;
  // Squad positions and marks come first: place names give way to them, never the other way.
  for (const st of sim.map.stations) {
    // A station being used wears a ring round it.
    const r = (calling.has(st.id) ? 17 : 9) * scale;
    taken.push(px(st.pos.x) - r, pz(st.pos.z) - r - scale, px(st.pos.x) + r, pz(st.pos.z) + r);
  }
  const squad = sim.actors.filter((a) => a.squad === me.squad && a.life !== 'out');
  for (const a of squad) {
    const x = px(a.pos.x);
    const y = pz(a.pos.z);
    taken.push(x - 9 * scale, y - 9 * scale, x + 9 * scale, y + 9 * scale);
  }
  for (const p of sim.pings) {
    if (p.squad === me.squad) taken.push(px(p.pos.x) - 8 * scale, pz(p.pos.z) - 8 * scale, px(p.pos.x) + 8 * scale, pz(p.pos.z) + 8 * scale);
  }
  // The landing mark and its word, then each squadmate's name, under their arrow or else above it.
  // A squad drops in close together, often right over a district's name.
  const target = me.dive?.target;
  let landing: { text: string; color: string; at: [number, number] } | null = null;
  if (target) {
    const x = px(target.x);
    const y = pz(target.z);
    taken.push(x - 9 * scale, y - 9 * scale, x + 9 * scale, y + 9 * scale);
    const far = beyondGlide(sim, me, target);
    const text = far ? 'LANDING: OUT OF REACH' : 'LANDING';
    const at = claim(g, text, 11 * scale, [17, -17, 30].map((dy): [number, number] => [x, y + dy * scale]));
    landing = { text, color: far ? '#ffc56b' : '#8ff6e2', at };
  }
  const names = squad.filter((a) => a.id !== me.id).map((a) => {
    const x = px(a.pos.x);
    const y = pz(a.pos.z);
    return { a, at: claim(g, a.name, 12 * scale, [16, 29, 42, -16, -29, 55].map((dy): [number, number] => [x, y + dy * scale])) };
  });
  // Flight logs: their diamonds sit where they are; their names move aside for all of the above.
  // A carried log rides just above its carrier's arrow.
  const logMarks = logs.map((l) => {
    const x = px(l.pos.x);
    const y = pz(l.pos.z) - (l.holder ? 13 * scale : 0);
    taken.push(x - 7 * scale, y - 7 * scale, x + 7 * scale, y + 7 * scale);
    const who = l.owner?.name ?? 'Log';
    return { x, y, carried: !!l.holder, text: l.holder ? `${who} · carried` : `${who} · ${clock(l.left)}` };
  }).map((m) => ({ ...m, at: logSpot(g, m.text, m.x, m.y, m.carried, 11 * scale, scale, ox, ox + image.width * k) }));
  for (const area of sim.map.areas) {
    const x = px(area.center.x);
    const y = pz(area.center.z);
    const name = area.name.toUpperCase();
    const at = claim(g, name, 13 * scale, [0, -20, 20, -36, 36].map((dy): [number, number] => [x, y + dy * scale]));
    label(g, name, at[0], at[1], 13 * scale, 'rgba(242,236,224,.86)');
  }
  const size = 11 * scale;
  for (const mk of sim.map.markers) {
    // A sign that only repeats a district's name adds nothing here.
    if (sim.map.areas.some((a) => a.name === mk.text)) continue;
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

  for (const st of sim.map.stations) drawStation(g, px(st.pos.x), pz(st.pos.z), 8 * scale, calling.has(st.id));
  for (const m of logMarks) {
    diamond(g, m.x, m.y, 7 * scale, LOG);
    label(g, m.text, m.at[0], m.at[1], 11 * scale, '#ffd0a0');
  }
  if (target && landing) {
    diamond(g, px(target.x), pz(target.z), 8 * scale, '#38e0c0');
    label(g, landing.text, landing.at[0], landing.at[1], 11 * scale, landing.color);
  }

  const { style } = panelSquad(sim, me);
  for (const a of squad) {
    const x = px(a.pos.x);
    const y = pz(a.pos.z);
    if (a.life === 'downed') {
      g.fillStyle = '#ff5a4f';
      const s = 7 * scale;
      g.fillRect(x - s, y - s / 3, s * 2, (s * 2) / 3);
      g.fillRect(x - s / 3, y - s, (s * 2) / 3, s * 2);
    } else arrow(g, x, y, a.yaw, (a.id === me.id ? 10 : 8) * scale, a.id === me.id ? '#ffffff' : style.color);
  }
  // After every arrow, so that none is drawn across a name.
  for (const { a, at } of names) label(g, a.name, at[0], at[1], 12 * scale, a.life === 'downed' ? '#ff8b82' : '#8ff6e2');

  label(g, 'N', ox + 16 * scale, oy + 16 * scale, 16 * scale, '#f2ece0');
  if (cursor) {
    const x = px(cursor.x);
    const y = pz(cursor.z);
    drawCursor(g, x, y, scale);
    const far = beyondGlide(sim, me, { x: cursor.x, y: 0, z: cursor.z });
    const metres = Math.round(Math.hypot(cursor.x - me.pos.x, cursor.z - me.pos.z));
    // Over your own head there is nothing to measure, only more to read.
    if (far || metres >= 5) label(g, far ? `${metres} m, out of reach` : `${metres} m`, x, y - 24 * scale, 12 * scale, far ? '#ffc56b' : '#f2ece0', true);
  }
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
  const key = (cls: string, text: string) => h('span', cls, text);
  const railKey = key('wl-legend-rail', 'Launch rail');
  const glideKey = key('wl-legend-glide', 'Glide reach');
  const stationKey = key('wl-legend-station', 'Station');
  const logKey = key('wl-legend-log', 'Flight log');
  const legend = h(
    'div',
    'wl-map-legend',
    key('wl-legend-you', 'You'),
    key('wl-legend-squad', 'Squad'),
    key('wl-legend-zone', 'Safe circle'),
    key('wl-legend-next', 'Next circle'),
    railKey,
    glideKey,
    stationKey,
    logKey,
  );
  const hint = h('p', 'wl-map-hint wl-off');
  const frameEl = h('div', 'wl-card wl-map-frame', head, canvas, legend, hint, warning);
  const el = h('section', 'wl-screen wl-dim wl-mapview', h('div', 'wl-screen-center', frameEl));
  el.setAttribute('aria-label', 'Map');

  let lastDraw = 0;
  let lastMove = performance.now();
  let cssW = 0;
  let cssH = 0;
  let fit: MapFit | null = null;
  let cursor: Point | null = null;
  let hintFor = '';

  /** The player, while on the rail or diving: only then can a landing be marked. */
  const dropping = (): { sim: Sim; me: Actor } | null => {
    const frame = ctx.frame();
    const sim = frame?.sim;
    const me = sim && frame.view && !frame.view.spectating ? sim.actor(frame.view.actorId) : undefined;
    return sim && me?.dive && me.life === 'alive' ? { sim, me } : null;
  };
  const inside = (sim: Sim, x: number, z: number): Point => {
    const { min, max } = sim.map.bounds;
    return { x: clamp(x, min.x, max.x), z: clamp(z, min.z, max.z) };
  };
  const mark = (x: number, z: number) => {
    const d = dropping();
    if (!d) return;
    cursor = inside(d.sim, x, z);
    ctx.deps.app.act({ type: 'markLanding', x: cursor.x, z: cursor.z });
    lastDraw = 0;
  };
  const worldAt = (e: MouseEvent): Point | null => {
    const r = canvas.getBoundingClientRect();
    if (!fit || !cssW || !r.width) return null;
    return { x: fit.worldX((e.clientX - r.left) * (cssW / r.width)), z: fit.worldZ((e.clientY - r.top) * (cssH / r.height)) };
  };
  canvas.addEventListener('pointermove', (e) => {
    const d = dropping();
    const p = d && worldAt(e);
    if (p) cursor = inside(d.sim, p.x, p.z);
  });
  canvas.addEventListener('click', (e) => {
    const p = worldAt(e);
    if (p) mark(p.x, p.z);
  });

  const showHint = (marking: boolean, marked: boolean) => {
    const device = ctx.glyphs.device;
    const tag = marking ? `${device}:${marked}` : '';
    if (tag === hintFor) return;
    hintFor = tag;
    hint.textContent = '';
    setClass(hint, 'wl-off', !marking);
    if (!marking) return;
    if (marked) hint.append(h('b', 'wl-map-marked', 'Landing marked.'));
    const k = (label: string) => keycap(label, device);
    if (isPad(device)) hint.append(k('L stick'), k('D-pad'), ' move  ', k(codeLabel('B0', device)), ' mark your landing  ', k(codeLabel('B1', device)), ' close');
    else hint.append('Click the map, or move with ', k('↑'), k('↓'), k('←'), k('→'), ' and press ', k('Enter'), ' to mark your landing');
  };

  /** Keep the cursor alive during the drop and let the left stick steer it. */
  const steer = () => {
    const now = performance.now();
    const dt = Math.min(0.05, (now - lastMove) / 1000);
    lastMove = now;
    const d = dropping();
    setClass(el, 'wl-marking', !!d);
    showHint(!!d, !!d?.me.dive?.target);
    if (!d) {
      cursor = null;
      return;
    }
    const from = d.me.dive!.target ?? d.me.pos;
    cursor ??= inside(d.sim, from.x, from.z);
    const stick = ctx.deps.input.menuStick();
    const push = Math.min(1, Math.hypot(stick.x, stick.y));
    if (push <= 0.02) return;
    // The stick's own deflection squares the response: fine near the centre, fast at the rim.
    const speed = ((d.sim.map.bounds.max.x - d.sim.map.bounds.min.x) / CURSOR_CROSSING) * push;
    cursor = inside(d.sim, cursor.x + stick.x * speed * dt, cursor.z + stick.y * speed * dt);
  };

  const update = (frame: UiFrame) => {
    // On a controller the map button doubles as menu navigation, so Back closes.
    const device = ctx.glyphs.device;
    fillKeycap(closeKey, isPad(device) ? codeLabel('B1', device) : ctx.glyphs.get('map'), device);
    const sim = frame.sim;
    const me = sim && frame.view ? sim.actor(frame.view.actorId) : undefined;
    if (!sim || !me) return;
    steer();
    setText(title, sim.map.name);
    const left = frame.hud?.squadsLeft ?? squadsAlive(sim);
    const zone = zoneStatus(sim.zone, sim.time);
    const squads = `${left} ${left === 1 ? 'squad' : 'squads'} left`;
    // Before the first circle is announced, Trios still has a time to plan around.
    const first = !zone && sim.rules.id === 'trios' ? frame.hud?.timer : undefined;
    const front = zone ? zoneLine(zone) : first !== undefined ? `Salt front closes in ${clock(first)}` : '';
    setText(sub, sim.rules.id === 'range' ? 'Training course' : front ? `${squads} · ${front}` : squads);
    setClass(warning, 'wl-off', sim.time - me.lastHurtAt > 1.2);
    const now = performance.now();
    // Smooth while a cursor moves, light otherwise.
    if (now - lastDraw < (cursor ? 25 : 90)) return;
    lastDraw = now;
    const settings = ctx.deps.store.settings;
    setClass(legend, 'wl-no-zone', !zone);
    setClass(railKey, 'wl-off', !sim.rail);
    setClass(glideKey, 'wl-off', !me.dive);
    setClass(stationKey, 'wl-off', !sim.map.stations.length);
    setClass(logKey, 'wl-off', !sim.logs.some((l) => l.squad === me.squad));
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
    fit = fitMap(image, cssW, cssH);
    drawFullMap(g, image, sim, me, cssW, cssH, settings.access.uiScale, cursor);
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
      const d = dropping();
      if (!d) return false;
      const at = cursor ?? inside(d.sim, d.me.pos.x, d.me.pos.z);
      if (i === 'confirm') {
        mark(at.x, at.z);
        return true;
      }
      const step = STEPS[i];
      if (!step) return false;
      // As many presses to cross the wide basin as the basin.
      const { min, max } = d.sim.map.bounds;
      const reach = CURSOR_STEP * Math.max(1, (max.x - min.x) / STEP_SPAN);
      // A pushed stick already moves the cursor smoothly; its navigation repeats are dropped.
      const stick = ctx.deps.input.menuStick();
      if (Math.hypot(stick.x, stick.y) < 0.3) cursor = inside(d.sim, at.x + step[0] * reach, at.z + step[1] * reach);
      lastDraw = 0;
      return true;
    },
  };
}
