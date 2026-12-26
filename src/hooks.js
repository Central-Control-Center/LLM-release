// How a copy & paste AI (Pickle, Muse…) learns that a new turn is waiting for it
// ("새 글 알리는 방법", Figma v0.3.0 screen 21):
//   'webhook' = the app POSTs the turn to the AI's webhook address right away
//   'poll'    = the AI checks GET /api/hooks/pending every few minutes
//   'manual'  = the person copies the card into the app (default)
// The copy card is always shown too, so nothing is lost when delivery fails.
// Settings live in settings.HOOKS on this device only (addresses are not synced).

export const HOOK_MODES = ['webhook', 'poll', 'manual'];
export const MAX_FAILS = 3; // after this many webhook failures in a row → fallback
export const POLL_MINUTES = 5;
const TIMEOUT_MS = 8000;

export const hookKey = (p) => String(p?.llm || p?.name || '').trim().toLowerCase();

export function hookPrefs(settings, key) {
  const all = settings?.HOOKS && typeof settings.HOOKS === 'object' ? settings.HOOKS : {};
  const h = all[key] || {};
  return {
    mode: HOOK_MODES.includes(h.mode) ? h.mode : 'manual',
    url: typeof h.url === 'string' ? h.url : '',
    fallback: h.fallback === 'manual' ? 'manual' : 'poll',
    fails: Number(h.fails) || 0,
    ...(h.lastTest ? { lastTest: h.lastTest } : {}),
    ...(h.switchedAt ? { switchedAt: h.switchedAt } : {}),
    ...(h.lastPollAt ? { lastPollAt: h.lastPollAt } : {}),
  };
}

export function checkHookUrl(url) {
  let u;
  try {
    u = new URL(String(url || '').trim());
  } catch {
    throw new Error('웹훅 주소를 읽지 못했어요. https://로 시작하는 주소를 넣어 주세요.');
  }
  if (!/^https?:$/.test(u.protocol)) throw new Error('웹훅 주소는 http:// 또는 https://로 시작해야 해요.');
  if (u.username || u.password) throw new Error('주소에 아이디나 비밀번호를 넣지 말아 주세요.');
  return u.toString();
}

// Save one AI's delivery settings. Returns the new prefs.
export function saveHook(store, key, patch) {
  const all = { ...(store.getSettings().HOOKS || {}) };
  const cur = hookPrefs(store.getSettings(), key);
  const next = { ...cur, ...patch };
  if (patch.mode !== undefined && !HOOK_MODES.includes(patch.mode)) throw new Error('알 수 없는 방식이에요');
  if (patch.url !== undefined) next.url = patch.url ? checkHookUrl(patch.url) : '';
  if (next.mode === 'webhook' && !next.url) throw new Error('바로 깨우기를 쓰려면 웹훅 주소를 넣어 주세요.');
  if (patch.mode === 'webhook') next.fails = 0;
  all[key] = next;
  store.saveSettings({ HOOKS: all });
  return hookPrefs(store.getSettings(), key);
}

// POST one payload to the webhook. Resolves { ok, ms, error? }; never throws.
export async function postHook(fetchImpl, url, payload) {
  const started = Date.now();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': 'llm-control-center' },
      body: JSON.stringify(payload),
      signal: ctl.signal,
    });
    if (!res.ok) return { ok: false, ms: Date.now() - started, error: `HTTP ${res.status}` };
    return { ok: true, ms: Date.now() - started };
  } catch (err) {
    return { ok: false, ms: Date.now() - started, error: ctl.signal.aborted ? '응답 시간 초과' : String(err?.message || err) };
  } finally {
    clearTimeout(timer);
  }
}

// Deliver a waiting turn. Counts failures; after MAX_FAILS in a row the AI switches to
// its fallback and onSwitch is called once.
export async function deliverTurn({ store, fetchImpl, agent, payload, onSwitch }) {
  const key = hookKey(agent);
  const h = hookPrefs(store.getSettings(), key);
  if (h.mode !== 'webhook' || !h.url) return null;
  const r = await postHook(fetchImpl, h.url, payload);
  const fails = r.ok ? 0 : h.fails + 1;
  if (!r.ok && fails >= MAX_FAILS) {
    saveHook(store, key, { mode: h.fallback, fails, switchedAt: new Date().toISOString() });
    onSwitch?.({ key, fallback: h.fallback, error: r.error });
  } else saveHook(store, key, { fails });
  return r;
}

export function connectLabel(p, settings) {
  if (p.provider === 'manual') {
    const h = hookPrefs(settings, hookKey(p));
    if (h.mode === 'webhook') return { kind: 'webhook', label: '웹훅 · 바로 깨워요' };
    if (h.mode === 'poll') return { kind: 'poll', label: `${POLL_MINUTES}분마다 확인해요` };
    return { kind: 'manual', label: '붙여넣기' };
  }
  if (p.provider === 'mock') return { kind: 'mock', label: '연습용' };
  if (p.provider === 'ollama') return { kind: 'local', label: '내 컴퓨터' };
  if (String(p.provider).endsWith('-cli')) return { kind: 'cli', label: '내 컴퓨터 · 바로 답해요' };
  return { kind: 'api', label: 'API · 바로 답해요' };
}
