// "내 차례" notifications: when an AI waits for the person, a job ends or fails.
//
// Delivery:
//  - every notification goes to the /api/events stream (event "notify") and to
//    GET /api/notifications. The app window shows it as a Mac notification
//    (prefs.mac); the phone app shows it (prefs.phone).
//  - a signed-in phone also gets a push through our hub (src/hubInbox.js), so it
//    comes when the app is closed or away from home. Only the kind goes out,
//    never the title or conversation content.
//  - quiet hours: notifications are kept and sent as one summary afterwards.
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';

export const NOTIFY_DEFAULTS = {
  waiting: true,
  done: true,
  failed: true,
  rounds: false,
  mac: true,
  phone: true,
  quiet: false,
  quietStart: '23:00',
  quietEnd: '08:00',
};
const KINDS = ['waiting', 'done', 'failed', 'rounds'];
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export function validatePrefs(patch) {
  const out = {};
  for (const [k, v] of Object.entries(patch || {})) {
    if (!(k in NOTIFY_DEFAULTS)) continue;
    if (typeof NOTIFY_DEFAULTS[k] === 'boolean') out[k] = !!v;
    else if (k === 'quietStart' || k === 'quietEnd') {
      if (!HHMM.test(String(v))) throw new Error('시간은 23:00 같은 모양으로 적어 주세요');
      out[k] = String(v);
    }
  }
  return out;
}

const minutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
export function inQuietHours(prefs, date) {
  if (!prefs.quiet) return false;
  const now = date.getHours() * 60 + date.getMinutes();
  const a = minutes(prefs.quietStart);
  const b = minutes(prefs.quietEnd);
  return a <= b ? now >= a && now < b : now >= a || now < b;
}

export class Notifier extends EventEmitter {
  constructor({ store, now = () => new Date(), keep = 200 }) {
    super();
    this.store = store;
    this.now = now;
    this.keep = keep;
    this.items = [];
    this.held = [];
    this.recent = new Map(); // dedupe key -> time
  }

  prefs() {
    const saved = this.store.getSettings().NOTIFY || {};
    return Object.fromEntries(Object.entries(NOTIFY_DEFAULTS).map(([k, v]) => [k, saved[k] ?? v]));
  }
  setPrefs(patch) {
    const next = { ...this.prefs(), ...validatePrefs(patch) };
    this.store.saveSettings({ NOTIFY: next });
    return next;
  }

  // { kind: waiting|done|failed|rounds, title, body?, roomId?, sessionId?, key?, topic?, editId? }
  // key: the same key within 10 minutes is sent once.
  notify({ kind, title, body = '', roomId, sessionId, key, topic, editId, test = false }) {
    const prefs = this.prefs();
    if (!test && KINDS.includes(kind) && !prefs[kind]) return null;
    const at = this.now();
    if (key) {
      const last = this.recent.get(key);
      if (last && at - last < 10 * 60 * 1000) return null;
      this.recent.set(key, at);
      if (this.recent.size > 500) this.recent.delete(this.recent.keys().next().value);
    }
    const n = {
      id: 'n_' + crypto.randomBytes(6).toString('hex'),
      kind,
      title: String(title).slice(0, 120),
      body: String(body || '').slice(0, 200),
      ...(roomId ? { roomId } : {}),
      ...(sessionId ? { sessionId } : {}),
      ...(topic ? { topic } : {}),
      ...(editId ? { editId } : {}),
      at: at.toISOString(),
      mac: prefs.mac,
      phone: prefs.phone,
    };
    this.items.push(n);
    if (this.items.length > this.keep) this.items.splice(0, this.items.length - this.keep);
    if (!test && inQuietHours(prefs, at)) {
      this.held.push(n);
      return { ...n, held: true };
    }
    this.emit('notify', n);
    return n;
  }

  // Called every minute: after quiet hours, one summary of what was held.
  tick() {
    if (!this.held.length) return null;
    const prefs = this.prefs();
    if (inQuietHours(prefs, this.now())) return null;
    const held = this.held.splice(0);
    const waiting = held.filter((h) => h.kind === 'waiting').length;
    const n = {
      id: 'n_' + crypto.randomBytes(6).toString('hex'),
      kind: 'summary',
      of: held.some((h) => h.topic === 'approval') ? 'approval' : waiting ? 'waiting' : 'done',
      title: `조용한 시간 동안 알림 ${held.length}개`,
      body: waiting ? `내 답을 기다리는 일이 ${waiting}개 있어요` : '맡긴 일 소식이 있어요',
      at: this.now().toISOString(),
      mac: prefs.mac,
      phone: prefs.phone,
    };
    this.items.push(n);
    this.emit('notify', n);
    return n;
  }

  list(since) {
    const t = since ? Date.parse(since) : NaN;
    return Number.isNaN(t) ? [...this.items] : this.items.filter((n) => Date.parse(n.at) > t);
  }
}
