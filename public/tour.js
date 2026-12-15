// First-launch coach marks (Figma v0.2.0: Coach Mark 49:1960, Coach Ring 49:1996, states 01-2..01-4).
// Each step is anchored to a real element: its position is measured every frame while the tour is open,
// so the ring and the bubble follow window resizes, layout changes and scrolling. No screenshots, no dimming.

export const TOUR_STORAGE_KEY = 'lcc.tour.v1';

export const TOUR_STEPS = [
  { target: '#new-room', title: '대화방을 만들어요', text: '방을 만들면 연결된 AI들이 함께 들어와 답해요.' },
  { target: '#main-tabs [data-tab="sessions"]', title: '다른 AI와 나눈 대화도 모여요', text: 'Claude Code, Codex, Gemini CLI의 세션을 자동으로 불러와 여기서 봐요.' },
  { target: '#main-tabs [data-tab="settings"]', title: 'AI 연결은 설정에서', text: '이 컴퓨터에서 쓸 수 있는 AI를 찾아 줘요. 안내는 설정에서 다시 볼 수 있어요.' },
];

const RING_PAD = 4; // ring sits 4px outside the target
const GAP = 8; // space between ring and bubble caret
const EDGE = 8; // keep the bubble this far from the window edge
const CARET_INSET = 23; // caret center from the bubble's left edge (Figma caret=start)
const CARET_MIN = 16;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/**
 * Where to put the bubble for a target rect. Pure, so it can be tested without a browser.
 * Below the target by default; above it when there is no room below. The caret points at the target center.
 */
export function placeBubble(target, bubble, viewport) {
  const center = target.left + target.width / 2;
  const left = clamp(center - CARET_INSET, EDGE, Math.max(EDGE, viewport.width - bubble.width - EDGE));
  const belowTop = target.top + target.height + RING_PAD + GAP;
  const aboveTop = target.top - RING_PAD - GAP - bubble.height;
  const fitsBelow = belowTop + bubble.height <= viewport.height - EDGE;
  const side = fitsBelow || aboveTop < EDGE ? 'below' : 'above';
  const caretX = clamp(center - left, CARET_MIN, Math.max(CARET_MIN, bubble.width - CARET_MIN));
  return { side, top: side === 'below' ? belowTop : aboveTop, left, caretX };
}

export function isTourDone(storage = globalThis.localStorage) {
  try {
    return storage?.getItem(TOUR_STORAGE_KEY) === 'done';
  } catch {
    return false;
  }
}

function markDone(storage = globalThis.localStorage) {
  try {
    storage?.setItem(TOUR_STORAGE_KEY, 'done');
  } catch {}
}

const visible = (el) => {
  if (!el || !el.isConnected) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
};

/**
 * createTour({ steps, onBeforeStart }) → { start, stop, active }
 * While the tour is open, <body data-tour="on"> is set and a `tour:change` event fires on window,
 * so other hints (Hint bubbles) can stay hidden and come back once it ends.
 */
export function createTour({ steps = TOUR_STEPS, onBeforeStart } = {}) {
  let index = -1;
  let ring = null;
  let bubble = null;
  let frame = 0;
  let last = '';
  let restoreFocus = null;

  const build = () => {
    ring = document.createElement('div');
    ring.className = 'coach-ring';
    ring.setAttribute('aria-hidden', 'true');

    bubble = document.createElement('div');
    bubble.className = 'coach-mark';
    bubble.setAttribute('role', 'dialog');
    bubble.setAttribute('aria-labelledby', 'coach-title');
    bubble.setAttribute('aria-describedby', 'coach-text');
    bubble.innerHTML = `
      <span class="coach-caret" aria-hidden="true"></span>
      <div class="coach-step caption" id="coach-step"></div>
      <div class="coach-title strong" id="coach-title"></div>
      <p class="coach-text" id="coach-text"></p>
      <div class="coach-actions">
        <button type="button" class="coach-skip">건너뛰기</button>
        <button type="button" class="primary coach-next">다음</button>
      </div>`;
    bubble.querySelector('.coach-skip').onclick = () => stop(true);
    bubble.querySelector('.coach-next').onclick = () => go(index + 1);
    document.body.append(ring, bubble);
  };

  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      stop(true);
    }
  };

  // Follow the target: measure each frame, move only when something changed.
  const track = () => {
    frame = requestAnimationFrame(track);
    const el = document.querySelector(steps[index]?.target);
    if (!visible(el)) {
      ring.hidden = bubble.hidden = true;
      last = '';
      return;
    }
    ring.hidden = bubble.hidden = false;
    const r = el.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    const bw = bubble.offsetWidth;
    const bh = bubble.offsetHeight;
    const key = [r.left, r.top, r.width, r.height, vw, vh, bw, bh].map(Math.round).join(',');
    if (key === last) return;
    last = key;
    Object.assign(ring.style, {
      left: `${r.left - RING_PAD}px`,
      top: `${r.top - RING_PAD}px`,
      width: `${r.width + RING_PAD * 2}px`,
      height: `${r.height + RING_PAD * 2}px`,
    });
    const p = placeBubble(r, { width: bw, height: bh }, { width: vw, height: vh });
    bubble.dataset.side = p.side;
    bubble.style.left = `${p.left}px`;
    bubble.style.top = `${p.top}px`;
    bubble.style.setProperty('--caret-x', `${p.caretX}px`);
  };

  const go = (i) => {
    // Skip steps whose target is not on screen (e.g. hidden in a narrow layout).
    while (i < steps.length && !visible(document.querySelector(steps[i].target))) i++;
    if (i >= steps.length) return stop(true);
    index = i;
    const s = steps[i];
    const shown = steps.filter((x) => visible(document.querySelector(x.target)));
    const n = shown.indexOf(s) + 1;
    const isLast = !steps.slice(i + 1).some((x) => visible(document.querySelector(x.target)));
    bubble.querySelector('.coach-step').textContent = `${n} / ${shown.length}`;
    bubble.querySelector('.coach-title').textContent = s.title;
    bubble.querySelector('.coach-text').textContent = s.text;
    bubble.querySelector('.coach-next').textContent = isLast ? '시작하기' : '다음';
    document.querySelector(s.target).scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    last = '';
    bubble.querySelector('.coach-next').focus({ preventScroll: true, focusVisible: false });
  };

  function start() {
    if (index >= 0) stop(false);
    onBeforeStart?.();
    restoreFocus = document.activeElement;
    build();
    document.body.dataset.tour = 'on';
    window.dispatchEvent(new CustomEvent('tour:change', { detail: { active: true } }));
    document.addEventListener('keydown', onKey, true);
    index = 0;
    go(0);
    if (index >= 0) track();
  }

  function stop(remember = true) {
    if (index < 0 && !ring) return;
    cancelAnimationFrame(frame);
    document.removeEventListener('keydown', onKey, true);
    ring?.remove();
    bubble?.remove();
    ring = bubble = null;
    index = -1;
    delete document.body.dataset.tour;
    if (remember) markDone();
    window.dispatchEvent(new CustomEvent('tour:change', { detail: { active: false } }));
    if (restoreFocus?.isConnected) restoreFocus.focus?.({ preventScroll: true });
  }

  return { start, stop, active: () => index >= 0 };
}
