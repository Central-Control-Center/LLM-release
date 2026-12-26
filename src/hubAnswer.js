// This computer answers questions from the owner's phone (Figma v0.3.0 37, M20, M21).
//
// The phone's room asks over the hub's live link (src/sync/live.js, docs/hub-protocol.md);
// the official programs signed in on this computer answer, and the text goes back while it is
// being written. Only devices of the same account can ask: every message is sealed with the
// account key. Sign-ins stay in the programs that own them and are never read or sent.
import { setupStatus } from './setup.js';
import { chat as chatProvider } from './providers.js';
import { subscriptionProblem } from './cliProviders.js';
import { museProblem } from './museCode.js';

// What a phone can't run by itself. API-key AIs are left out: the phone calls those directly.
export const ANSWER_WITH = ['claude-cli', 'codex-cli', 'antigravity-cli', 'gemini-cli', 'muse-cli', 'ollama'];

const DELTA_MS = 150;
const WORKING_MS = 5000;
const KEEP_MS = 10 * 60000; // a finished answer waits this long for a phone that lost its connection
const ALONE_MS = 5 * 60000; // finish for someone who looked away, stop when nobody comes back
const LIMIT_MS = 15 * 60000; // after "limit used up", show it this long unless an answer succeeds
const MAX_AT_ONCE = 3;
const MAX_MESSAGES = 400;

// "resets 6pm (Asia/Seoul)" → "18:00", when the program says it.
export function resetTime(message) {
  const m = /resets?(?: at)?\s+(\d{1,2})(?::(\d\d))?\s*([ap])m/i.exec(String(message || ''));
  if (!m || m[1] < 1 || m[1] > 12) return '';
  return `${String((m[1] % 12) + (/p/i.test(m[3]) ? 12 : 0)).padStart(2, '0')}:${m[2] || '00'}`;
}

const STATES = { ready: 'ready', 'needs-login': 'login', 'needs-subscription': 'login', 'not-installed': 'off' };

export class HubAnswer {
  constructor({ sync, store, home, chatFn = chatProvider, listAis, statusMs = 60000, onChange = () => {} }) {
    Object.assign(this, { sync, store, chatFn, statusMs, onChange });
    this.listAis = listAis || (async () => setupStatus(store.getSettings(), home ? { home } : {}));
    this.jobs = new Map(); // ask id → job
    this.limited = new Map(); // ai id → time the limit was hit
    this.lastStatus = '';
    this.timer = setInterval(() => this.refresh(), statusMs);
    this.timer.unref?.();
  }

  close() {
    clearInterval(this.timer);
    for (const j of this.jobs.values()) this._drop(j);
  }

  // SyncEngine.onLive
  handle(type, a, b) {
    if (type === 'state') {
      if (a === 'connected') {
        this.lastStatus = '';
        this.refresh();
      } else this._alone(null);
    } else if (type === 'devices') this._alone(new Set(a.filter((d) => d.online).map((d) => d.id)));
    else if (type === 'options') {
      if (!this.on) this.stopAll();
      this.refresh();
    } else if (type === 'message') this._message(a, b);
    this.onChange();
  }

  get on() {
    return this.sync.signedIn && this.sync.options.answer;
  }

  running() {
    return [...this.jobs.values()].filter((j) => !j.end);
  }

  async refresh() {
    if (!this.sync.link?.connected) return;
    const status = { v: 1, answer: this.on, ais: [], busy: this.running().map((j) => ({ ai: j.ai, for: j.from })) };
    if (this.on) {
      const items = await this.listAis().catch(() => []);
      for (const i of items) {
        if (!ANSWER_WITH.includes(i.id)) continue;
        let state = STATES[i.status] || 'off';
        if (state === 'off') continue;
        if (state === 'ready' && Date.now() - (this.limited.get(i.id) || -Infinity) < LIMIT_MS) state = 'limit';
        status.ais.push({ id: i.id, name: i.name, state, model: i.model || '' });
      }
    }
    const s = JSON.stringify(status);
    if (s === this.lastStatus || !this.sync.link?.connected) return;
    this.lastStatus = s;
    this.sync.link.setStatus(status);
    this.onChange();
  }

  // ---- asks ----
  _send(job, msg) {
    try {
      this.sync.link?.send(job.from, { id: job.id, ...msg });
    } catch {}
  }

  _message(from, m) {
    if (!m || typeof m.id !== 'string' || m.id.length > 80) return;
    const known = this.jobs.get(m.id);
    if (m.t === 'stop') {
      if (known?.from === from) this._drop(known);
      return;
    }
    if (m.t !== 'ask') return;
    if (known) {
      // The phone reconnected and asks for the same answer: carry on from what is written.
      if (known.from !== from) return;
      this._send(known, { t: 'ack' });
      if (known.end) this._send(known, known.end);
      else {
        known.sent = known.text.length;
        this._send(known, { t: 'delta', at: 0, text: known.text });
      }
      return;
    }
    const job = { id: m.id, from, ai: m.ai, text: '', sent: 0, ctrl: new AbortController() };
    const refuse = (code, message) => this._send(job, { t: 'error', code, message });
    if (!this.on) return refuse('off', '이 컴퓨터는 휴대폰 질문에 답하지 않게 되어 있어요');
    if (!ANSWER_WITH.includes(m.ai) || !Array.isArray(m.messages) || !m.messages.length || m.messages.length > MAX_MESSAGES) return refuse('bad', '이 컴퓨터가 답할 수 없는 질문이에요');
    if (this.running().length >= MAX_AT_ONCE) return refuse('busy', '컴퓨터가 다른 질문에 답하고 있어요');
    this.jobs.set(job.id, job);
    this._send(job, { t: 'ack' });
    this._run(job, m);
  }

  async _run(job, m) {
    const flush = () => {
      job.flush = null;
      if (job.end || job.text.length <= job.sent) return;
      this._send(job, { t: 'delta', at: job.sent, text: job.text.slice(job.sent) });
      job.sent = job.text.length;
    };
    const working = setInterval(() => this._send(job, { t: 'working' }), WORKING_MS);
    working.unref?.();
    this.refresh();
    let end;
    try {
      const text = await this.chatFn(
        job.ai,
        {
          model: typeof m.model === 'string' ? m.model.slice(0, 100) : '',
          system: typeof m.system === 'string' ? m.system : '',
          messages: m.messages.map((x) => ({ role: x?.role === 'assistant' ? 'assistant' : 'user', content: String(x?.content ?? '') })),
          signal: job.ctrl.signal,
          onText: (t) => {
            job.text = String(t);
            job.flush ||= setTimeout(flush, DELTA_MS);
          },
        },
        this.store.getSettings(),
      );
      if (!String(text || '').trim()) throw new Error('빈 답이 왔어요');
      this.limited.delete(job.ai);
      end = { t: 'done', text: String(text) };
    } catch (err) {
      const code = museProblem(err.message) ? 'login' : subscriptionProblem(err.message);
      const resets = code === 'limit' ? resetTime(err.message) : '';
      if (code === 'limit') this.limited.set(job.ai, Date.now());
      end = { t: 'error', code: job.ctrl.signal.aborted ? 'stopped' : code || 'failed', message: String(err.message || err).slice(0, 300), ...(resets ? { resets } : {}) };
    }
    clearInterval(working);
    clearTimeout(job.flush);
    if (!this.jobs.has(job.id)) return; // stopped by the phone
    job.end = end;
    this._send(job, end);
    job.keep = setTimeout(() => this.jobs.delete(job.id), KEEP_MS);
    job.keep.unref?.();
    this.refresh();
    this.onChange();
  }

  _drop(job) {
    this.jobs.delete(job.id);
    clearTimeout(job.keep);
    clearTimeout(job.alone);
    clearTimeout(job.flush);
    if (!job.end) job.ctrl.abort(new Error('멈췄어요'));
    this.refresh();
    this.onChange();
  }

  // "멈추기" on this computer: the phone is told, so it can say so in the room.
  stopAll() {
    for (const j of this.running()) {
      this._send(j, { t: 'error', code: 'stopped', message: '컴퓨터에서 멈췄어요' });
      this._drop(j);
    }
  }

  // online = Set of connected device ids, or null when this computer itself is offline.
  _alone(online) {
    for (const j of this.running()) {
      if (online?.has(j.from)) {
        clearTimeout(j.alone);
        j.alone = null;
      } else if (!j.alone) {
        j.alone = setTimeout(() => this._drop(j), ALONE_MS);
        j.alone.unref?.();
      }
    }
  }
}
