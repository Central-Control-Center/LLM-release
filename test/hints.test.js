import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickHint, placeHint, doneNow, readDone, HINTS_STORAGE_KEY, HINTS } from '../public/hints.js';

const manual = { id: 'manual', kind: 'manual', status: 'ready' };
const ollama = { id: 'ollama', kind: 'local', status: 'not-installed' };
const mock = manual; // nothing that can answer on its own
const gemini = { id: 'gemini-cli', kind: 'cli', status: 'ready' };
const vp = { width: 1440, height: 900 };
const bubble = { width: 232, height: 54 };

test('rooms tab: connect an AI first, then make the first room', () => {
  assert.equal(pickHint({ tab: 'rooms', setup: [mock, ollama], rooms: [] }), 'ai');
  assert.equal(pickHint({ tab: 'rooms', setup: [{ ...gemini, status: 'needs-login' }], rooms: [] }), 'ai');
  assert.equal(pickHint({ tab: 'rooms', setup: [mock, gemini], rooms: [] }), 'room');
  assert.equal(pickHint({ tab: 'rooms', setup: [gemini], rooms: [{ id: 'r1' }] }), null);
});

test('only one hint, and none while the tour runs or before data loads', () => {
  assert.equal(pickHint({ tab: 'rooms', setup: [], rooms: [], tour: true }), null);
  assert.equal(pickHint({ tab: 'rooms', setup: undefined, rooms: [] }), null);
  assert.equal(pickHint({ tab: 'rooms', setup: [gemini], rooms: [], roomsLoaded: false }), null);
  assert.equal(pickHint({ tab: null, setup: [], rooms: [] }), null);
  assert.equal(pickHint({ tab: 'settings', setup: [], rooms: [] }), null);
});

test('sessions tab: upload hint only when nothing was found without a filter', () => {
  assert.equal(pickHint({ tab: 'sessions', sessionList: undefined }), null); // still loading
  assert.equal(pickHint({ tab: 'sessions', sessionList: [] }), 'upload');
  assert.equal(pickHint({ tab: 'sessions', sessionList: [], filtered: true }), null);
  assert.equal(pickHint({ tab: 'sessions', sessionList: [{ id: 's' }] }), null);
});

test('a hint whose job was done once does not come back', () => {
  assert.deepEqual(doneNow({ setup: [gemini], rooms: [{}], sessionList: [{}] }).sort(), ['ai', 'room', 'upload']);
  assert.deepEqual(doneNow({ setup: [mock], rooms: [], sessionList: [] }), []);
  // All rooms deleted later: the room hint stays gone.
  assert.equal(pickHint({ tab: 'rooms', setup: [gemini], rooms: [], done: ['ai', 'room'] }), null);
  assert.equal(pickHint({ tab: 'rooms', setup: [mock], rooms: [], done: ['ai'] }), 'room');
});

test('done list is read safely from storage', () => {
  const store = new Map([[HINTS_STORAGE_KEY, '["room"]']]);
  assert.deepEqual(readDone({ getItem: (k) => store.get(k) ?? null }), ['room']);
  assert.deepEqual(readDone({ getItem: () => 'not json' }), []);
  assert.deepEqual(readDone({ getItem: () => { throw new Error('blocked'); } }), []);
});

test('below-end: under the button, caret on its center near the right end', () => {
  const t = { left: 178, top: 115, width: 85, height: 36 }; // 새 대화방
  const p = placeHint('below-end', t, bubble, vp);
  assert.equal(p.side, 'below');
  assert.equal(p.left + p.caretX, 178 + 85 / 2);
  assert.equal(p.caretX, bubble.width - 23);
  assert.ok(p.top > t.top + t.height);
});

test('right: beside the target, caret on its middle, kept inside the window', () => {
  const t = { left: 153, top: 70, width: 24, height: 18 }; // 설정 tab
  const p = placeHint('right', t, bubble, vp);
  assert.ok(p.left > t.left + t.width);
  assert.equal(p.top + p.caretY, 79);
  const narrow = placeHint('right', { left: 300, top: 60, width: 40, height: 20 }, bubble, { width: 360, height: 700 });
  assert.ok(narrow.left + bubble.width <= 360 - 8);
});

test('copy matches Figma and every hint points at a real control', () => {
  assert.equal(HINTS.room.title, '아직 대화방이 없어요');
  assert.equal(HINTS.ai.target, '#main-tabs [data-tab="settings"]');
  for (const h of Object.values(HINTS)) assert.ok(h.title && h.text && h.target);
});
