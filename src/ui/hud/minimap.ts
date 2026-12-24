/** Heading-up minimap: the pre-rendered map, squadmates, squad marks and the safe circle. */
import { h } from '../dom';
import { MapImageCache } from '../mapdraw';
import { panelSquad } from '../match-info';
import type { HudFrame } from './types';

/** Meters shown edge to edge. */
const SPAN = 64;

export class Minimap {
  readonly el: HTMLElement;
  private readonly canvas = h('canvas', 'wl-minimap-canvas');
  private readonly images = new MapImageCache();
  private drawnAt = -1;
  /** CSS pixels across; re-measured when the viewport or UI scale changes. */
  private size = 0;
  private sizeKey = '';

  constructor() {
    this.el = h('div', 'wl-minimap', this.canvas);
  }

  update(f: HudFrame): void {
    if (f.time - this.drawnAt < 1 / 30 && f.time >= this.drawnAt) return;
    this.drawnAt = f.time;
    const key = `${f.height}|${f.settings.access.uiScale}`;
    if (key !== this.sizeKey || !this.size) {
      this.sizeKey = key;
      this.size = this.canvas.clientWidth;
    }
    const size = this.size;
    if (!size) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (this.canvas.width !== Math.round(size * dpr)) {
      this.canvas.width = Math.round(size * dpr);
      this.canvas.height = Math.round(size * dpr);
    }
    const g = this.canvas.getContext('2d');
    if (!g) return;
    const image = this.images.get(f.sim.map, 6, f.settings.access.highContrast);
    const me = f.me;
    const c = size / 2;
    const k = size / SPAN;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, size, size);
    g.save();
    g.beginPath();
    g.rect(0, 0, size, size);
    g.clip();
    g.fillStyle = f.settings.access.highContrast ? '#05080d' : '#141d2b';
    g.fillRect(0, 0, size, size);
    g.translate(c, c);
    g.rotate(f.view.yaw);
    g.scale(k, k);
    g.translate(-me.pos.x, -me.pos.z);
    g.drawImage(image.canvas, image.minX, image.minZ, image.width, image.depth);

    const zone = f.sim.zone;
    if (zone?.active) {
      g.beginPath();
      g.arc(me.pos.x, me.pos.z, 4000, 0, Math.PI * 2);
      g.arc(zone.current.x, zone.current.z, Math.max(0, zone.current.r), 0, Math.PI * 2, true);
      g.fillStyle = 'rgba(238,228,210,.3)';
      g.fill('evenodd');
      g.beginPath();
      g.arc(zone.current.x, zone.current.z, Math.max(0, zone.current.r), 0, Math.PI * 2);
      g.strokeStyle = '#f2ece0';
      g.lineWidth = 2 / k;
      g.stroke();
      if (zone.next.r !== zone.current.r) {
        g.beginPath();
        g.arc(zone.next.x, zone.next.z, Math.max(0, zone.next.r), 0, Math.PI * 2);
        g.setLineDash([5 / k, 4 / k]);
        g.strokeStyle = '#f2a93b';
        g.stroke();
        g.setLineDash([]);
      }
    }

    for (const p of f.sim.pings) {
      if (p.squad !== me.squad) continue;
      const r = 4 / k;
      g.save();
      g.translate(p.pos.x, p.pos.z);
      g.rotate(-f.view.yaw);
      g.beginPath();
      if (p.kind === 'enemy' || p.kind === 'danger') {
        g.moveTo(0, r);
        g.lineTo(-r, -r * 0.8);
        g.lineTo(r, -r * 0.8);
        g.closePath();
        g.fillStyle = p.lastKnown ? 'rgba(255,106,61,.45)' : '#ff6a3d';
        g.fill();
      } else {
        g.rect(-r * 0.75, -r * 0.75, r * 1.5, r * 1.5);
        g.strokeStyle = p.kind === 'item' ? '#ffd23f' : '#38e0c0';
        g.lineWidth = 2 / k;
        g.stroke();
      }
      g.restore();
    }

    // Squadmates and objectives stay on the rim when they are beyond the map's edge.
    const rim = SPAN / 2 - 3;
    const pin = (x: number, z: number) => {
      let dx = x - me.pos.x;
      let dz = z - me.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > rim) {
        dx *= rim / d;
        dz *= rim / d;
      }
      g.translate(me.pos.x + dx, me.pos.z + dz);
    };

    for (const o of f.objectives) {
      const r = 4.5 / k;
      g.save();
      pin(o.pos.x, o.pos.z);
      g.rotate(-f.view.yaw);
      g.beginPath();
      if (o.kind === 'station' || o.kind === 'signal') g.arc(0, 0, r, 0, Math.PI * 2);
      else {
        g.moveTo(0, -r * 1.2);
        g.lineTo(r, 0);
        g.lineTo(0, r * 1.2);
        g.lineTo(-r, 0);
        g.closePath();
      }
      g.strokeStyle = 'rgba(0,0,0,.8)';
      g.lineWidth = 2.5 / k;
      g.stroke();
      g.fillStyle = o.kind === 'log' ? '#ff8a2a' : o.kind === 'landing' ? '#38e0c0' : '#ffb83d';
      g.fill();
      g.restore();
    }

    for (const a of f.sim.actors) {
      if (a.squad !== me.squad || a.id === me.id || a.life === 'out') continue;
      g.save();
      pin(a.pos.x, a.pos.z);
      if (a.life === 'downed') {
        g.rotate(-f.view.yaw);
        g.fillStyle = '#ff5a4f';
        const s = 5 / k;
        g.fillRect(-s, -s / 3, s * 2, (s * 2) / 3);
        g.fillRect(-s / 3, -s, (s * 2) / 3, s * 2);
      } else {
        g.rotate(-a.yaw);
        g.beginPath();
        g.moveTo(0, -6 / k);
        g.lineTo(4 / k, 3.5 / k);
        g.lineTo(-4 / k, 3.5 / k);
        g.closePath();
        g.fillStyle = panelSquad(f.sim, me).style.color;
        g.strokeStyle = 'rgba(0,0,0,.7)';
        g.lineWidth = 1.5 / k;
        g.stroke();
        g.fill();
      }
      g.restore();
    }
    g.restore();

    // View cone and own arrow stay upright at the centre.
    g.beginPath();
    g.moveTo(c, c);
    g.arc(c, c, size * 0.3, -Math.PI / 2 - 0.55, -Math.PI / 2 + 0.55);
    g.closePath();
    g.fillStyle = 'rgba(242,236,224,.09)';
    g.fill();
    g.beginPath();
    g.moveTo(c, c - 8);
    g.lineTo(c + 6, c + 6);
    g.lineTo(c, c + 3);
    g.lineTo(c - 6, c + 6);
    g.closePath();
    g.fillStyle = '#ffffff';
    g.strokeStyle = 'rgba(0,0,0,.8)';
    g.lineWidth = 1.5;
    g.stroke();
    g.fill();

    const nx = c + Math.sin(f.view.yaw) * (c - 11);
    const nz = c - Math.cos(f.view.yaw) * (c - 11);
    g.fillStyle = 'rgba(10,16,28,.85)';
    g.beginPath();
    g.arc(nx, nz, 8, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#f2ece0';
    g.font = '700 11px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('N', nx, nz + 0.5);
  }

  reset(): void {
    this.drawnAt = -1;
    this.sizeKey = '';
  }
}
