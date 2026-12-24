/** Settings persistence: what is saved comes back, and a broken store never breaks the game. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSettingsStore, defaultSettings } from '../src/config/settings';

function memory() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

test('changed settings and remapped bindings come back in a new session', () => {
  const storage = memory();
  const first = createSettingsStore(storage);
  assert.equal(first.persisted, true);
  const s = first.settings;
  s.video.quality = 'low';
  s.video.fov = 90;
  s.controls.mouseSensitivity = 1.7;
  s.controls.padSprintMode = 'hold';
  s.access.reducedMotion = true;
  s.access.uiScale = 1.25;
  s.game.specialist = 'gauge';
  s.game.seed = 42;
  s.bindings.kbm.jump = ['KeyJ'];
  s.bindings.kbm.inspect = [];
  s.bindings.dualsense.jump = ['B4'];
  first.save();
  assert.equal(first.persisted, true);

  const second = createSettingsStore(storage);
  assert.equal(second.persisted, true);
  assert.deepEqual(second.settings, s);
  // Each controller keeps its own profile.
  assert.deepEqual(second.settings.bindings.xbox, defaultSettings().bindings.xbox);
});

test('unknown keys and values of the wrong type are ignored', () => {
  const storage = memory();
  storage.setItem('wakeline:settings:v1', JSON.stringify({ video: { fov: 'wide', quality: 'high', gloss: 3 }, extra: true }));
  const s = createSettingsStore(storage).settings;
  assert.equal(s.video.quality, 'high');
  assert.equal(s.video.fov, defaultSettings().video.fov);
  assert.ok(!('gloss' in s.video) && !('extra' in s));
});

test('corrupt data falls back to defaults, and reset forgets what was saved', () => {
  const storage = memory();
  storage.setItem('wakeline:settings:v1', '{not json');
  const store = createSettingsStore(storage);
  assert.deepEqual(store.settings, defaultSettings());
  assert.equal(store.persisted, false);
  store.settings.video.fov = 80;
  store.save();
  assert.equal(store.persisted, true, 'saving over it works again');
  assert.equal(createSettingsStore(storage).settings.video.fov, 80);
  store.reset();
  assert.equal(storage.data.size, 0);
  assert.deepEqual(store.settings, defaultSettings());
});

test('storage that refuses reads or writes is reported, never thrown', () => {
  const refuse = () => {
    throw new Error('blocked');
  };
  const store = createSettingsStore({ getItem: refuse, setItem: refuse, removeItem: refuse });
  assert.equal(store.persisted, false);
  assert.doesNotThrow(() => store.save());
  assert.equal(store.persisted, false);
  assert.doesNotThrow(() => store.reset());
  const none = createSettingsStore(null);
  assert.equal(none.persisted, false);
  none.save();
  assert.equal(none.persisted, false);
});
