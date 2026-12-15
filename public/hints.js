// Next-action hints (Figma v0.2.0: component Hint 45:144, screens 01, 01-1, 08-1).
// A small bubble points at the one button to press next on an empty screen. At most one at a time,
// hidden while the first-launch tour runs (body[data-tour="on"]), and never shown again once its job is done.

export const HINTS_STORAGE_KEY = 'lcc.hints.done';

export const HINTS = {
  ai: {
    target: '#main-tabs [data-tab="settings"]',
    side: 'right',
    title: '연결된 AI가 없어요',
    text: '설정에서 이 컴퓨터의 AI를 찾아요',
  },
  room: {
    target: '#new-room',
    side: 'below-end',
    title: '아직 대화방이 없어요',
    text: '여기서 첫 대화방을 만들어 보세요',
  },
  upload: {
    target: '#side-sessions label.chip',
    side: 'right',
    title: '내보낸 대화도 모아 볼 수 있어요',
    text: 'ChatGPT·Claude.ai 대화 파일을 여기서 올려 보세요',
  },
};

const GAP = 4; // space between target and bubble (caret sits in it)
const EDGE = 8; // keep the bubble this far from the window edge
const CARET_INSET = 23; // caret center from the bubble's near edge (Figma: 16 padding + half of the 14px caret)
const CARET_MIN = 16;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** True when at least one AI can answer now (AI 연결 status). Copy & paste and the offline Mock don't count. */
export const hasRealAI = (setup = []) => setup.some((i) => i.status === 'ready' && i.kind !== 'manual' && i.id !== 'mock');

/**
 * Which jobs are already done, from what the app knows now. Done jobs are remembered,
 * so deleting every room later does not bring the hint back.
 */
export function doneNow({ setup, rooms, sessionList }) {
  const done = [];
  if (Array.isArray(setup) && hasRealAI(setup)) done.push('ai');
  if (rooms?.length) done.push('room');
  if (sessionList?.length) done.push('upload');
  return done;
}

/**
 * Which hint to show for the current tab, or null. Pure, so it can be tested without a browser.
 * Rooms tab: connect an AI first, then make the first room. Sessions tab: upload when nothing was found.
 */
export function pickHint({ tab, setup, rooms, roomsLoaded = true, sessionList, filtered = false, tour = false, done = [] }) {
  if (tour) return null;
  const isDone = (k) => done.includes(k);
  if (tab === 'rooms') {
    if (!Array.isArray(setup)) return null; // still checking this computer
    if (!isDone('ai') && !hasRealAI(setup)) return 'ai';
    if (roomsLoaded && !isDone('room') && !rooms?.length) return 'room';
    return null;
  }
  if (tab === 'sessions') {
    if (Array.isArray(sessionList) && !sessionList.length && !filtered && !isDone('upload')) return 'upload';
  }
  return null;
}

/**
 * Where to put the bubble. `below-end`: under the target, right edges lined up, caret near the right end.
 * `right`: beside the target, caret on the left edge pointing at the target's middle.
 */
export function placeHint(side, target, bubble, viewport) {
  const cx = target.left + target.width / 2;
  const cy = target.top + target.height / 2;
  if (side === 'right') {
    const left = clamp(target.left + target.width + GAP + 6, EDGE, Math.max(EDGE, viewport.width - bubble.width - EDGE));
    const top = clamp(cy - bubble.height / 2, EDGE, Math.max(EDGE, viewport.height - bubble.height - EDGE));
    const caretY = clamp(cy - top, CARET_MIN, Math.max(CARET_MIN, bubble.height - CARET_MIN));
    return { side, left, top, caretY };
  }
  const left = clamp(cx - (bubble.width - CARET_INSET), EDGE, Math.max(EDGE, viewport.width - bubble.width - EDGE));
  const top = target.top + target.height + GAP + 6;
  const caretX = clamp(cx - left, CARET_MIN, Math.max(CARET_MIN, bubble.width - CARET_MIN));
  return { side: 'below', left, top, caretX };
}

export function readDone(storage = globalThis.localStorage) {
  try {
    const v = JSON.parse(storage?.getItem(HINTS_STORAGE_KEY) || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function saveDone(list, storage = globalThis.localStorage) {
  try {
    storage?.setItem(HINTS_STORAGE_KEY, JSON.stringify(list));
  } catch {}
}

const visible = (el) => {
  if (!el || !el.isConnected) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
};

/**
 * createHints(read) → { refresh }. `read()` returns { tab, setup, rooms, roomsLoaded, sessionList, filtered }.
 * Call refresh() whenever any of those change. The tour's `tour:change` event refreshes on its own.
 */
export function createHints(read) {
  let bubble = null;
  let current = null;
  let frame = 0;
  let last = '';

  const build = () => {
    bubble = document.createElement('div');
    bubble.className = 'next-hint';
    bubble.setAttribute('role', 'status');
    bubble.innerHTML = '<span class="next-hint-caret" aria-hidden="true"></span><div class="next-hint-title label"></div><p class="next-hint-text caption"></p>';
    document.body.appendChild(bubble);
  };

  const hide = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    current = null;
    last = '';
    if (bubble) bubble.hidden = true;
    delete document.body.dataset.hint;
  };

  const place = () => {
    frame = 0;
    if (!current) return;
    const def = HINTS[current];
    const target = document.querySelector(def.target);
    if (!visible(target)) {
      bubble.hidden = true;
    } else {
      bubble.hidden = false;
      const r = target.getBoundingClientRect();
      const b = bubble.getBoundingClientRect();
      const p = placeHint(def.side, r, { width: b.width, height: b.height }, { width: innerWidth, height: innerHeight });
      const key = `${p.side}|${p.left}|${p.top}|${p.caretX}|${p.caretY}`;
      if (key !== last) {
        last = key;
        bubble.dataset.side = p.side;
        bubble.style.left = `${p.left}px`;
        bubble.style.top = `${p.top}px`;
        if (p.caretX != null) bubble.style.setProperty('--caret-x', `${p.caretX}px`);
        if (p.caretY != null) bubble.style.setProperty('--caret-y', `${p.caretY}px`);
      }
    }
    // Follow layout changes (resize, sidebar list growing) while the hint is open.
    frame = requestAnimationFrame(place);
  };

  const refresh = () => {
    const s = read();
    const done = new Set(readDone());
    const before = done.size;
    for (const k of doneNow(s)) done.add(k);
    if (done.size !== before) saveDone([...done]);
    const next = pickHint({ ...s, tour: document.body.dataset.tour === 'on', done: [...done] });
    if (next === current) return next;
    if (!next) {
      hide();
      return null;
    }
    if (!bubble) build();
    current = next;
    last = '';
    bubble.querySelector('.next-hint-title').textContent = HINTS[next].title;
    bubble.querySelector('.next-hint-text').textContent = HINTS[next].text;
    bubble.dataset.hint = next;
    document.body.dataset.hint = next; // lets CSS hide text the bubble repeats
    if (!frame) place();
    return next;
  };

  addEventListener('tour:change', refresh);
  return { refresh, get current() { return current; } };
}
