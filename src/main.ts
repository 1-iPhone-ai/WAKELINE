/** Browser entry point. */
import { startApp } from './app/app';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const root = document.getElementById('ui-root') as HTMLElement;

/** Shown when the game cannot start at all (no WebGL 2, a failed chunk...). */
function fatal(err: unknown): void {
  console.error(err);
  root.textContent = '';
  const box = document.createElement('div');
  box.setAttribute('role', 'alert');
  box.style.cssText = 'position:fixed;inset:0;display:grid;place-content:center;gap:16px;text-align:center;background:#0d1117;color:#f2ece0;font:16px system-ui;padding:24px';
  const msg = document.createElement('p');
  msg.textContent = `The game could not start. It needs a desktop browser with WebGL 2. (${err instanceof Error ? err.message : String(err)})`;
  const retry = document.createElement('button');
  retry.textContent = 'Retry';
  retry.style.cssText = 'font:inherit;padding:10px 24px;justify-self:center';
  retry.addEventListener('click', () => location.reload());
  box.append(msg, retry);
  root.append(box);
  retry.focus();
}

try {
  startApp(canvas, root);
} catch (err) {
  fatal(err);
}
