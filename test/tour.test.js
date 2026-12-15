import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeBubble, isTourDone, TOUR_STORAGE_KEY, TOUR_STEPS } from '../public/tour.js';

const vp = { width: 1440, height: 900 };
const bubble = { width: 296, height: 150 };

test('bubble sits below the target with the caret on its center', () => {
  const t = { left: 178, top: 115, width: 85, height: 36 };
  const p = placeBubble(t, bubble, vp);
  assert.equal(p.side, 'below');
  assert.equal(p.top, 115 + 36 + 4 + 8);
  assert.equal(p.left + p.caretX, 178 + 85 / 2);
});

test('bubble flips above when there is no room below', () => {
  const t = { left: 600, top: 820, width: 80, height: 36 };
  const p = placeBubble(t, bubble, vp);
  assert.equal(p.side, 'above');
  assert.equal(p.top, 820 - 4 - 8 - 150);
});

test('bubble stays inside a narrow window and the caret still points at the target', () => {
  const narrow = { width: 360, height: 700 };
  const t = { left: 300, top: 60, width: 40, height: 34 };
  const p = placeBubble(t, bubble, narrow);
  assert.ok(p.left >= 8 && p.left + bubble.width <= narrow.width - 8);
  assert.equal(p.left + p.caretX, 320);
});

test('caret never leaves the rounded bubble edge', () => {
  const p = placeBubble({ left: 0, top: 10, width: 4, height: 4 }, bubble, vp);
  assert.ok(p.caretX >= 16);
});

test('tour is remembered per computer and has three short steps', () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  assert.equal(isTourDone(storage), false);
  storage.setItem(TOUR_STORAGE_KEY, 'done');
  assert.equal(isTourDone(storage), true);
  assert.equal(TOUR_STEPS.length, 3);
});
