// '내 차례' away from home (Figma v0.3.0 39-1, M22): this computer shows the owner's phone what
// waits for an answer, and takes the phone's yes or no to a file change.
//
// Everything goes over the hub's live link, sealed with the account key, so the hub can read
// none of it. The first answer wins: whoever answers second is told what was already decided.
// Notifications ask the hub to wake a phone, and carry only what kind of thing it is and how
// many (docs/hub-protocol.md).
import { editDiff, editSummary } from './work.js';

const SEND_MS = 250; // several changes at once go out as one
const RECENT_MS = 24 * 3600 * 1000;
const RECENT_MAX = 20;
const AGAIN_AFTER_MS = 60000; // offline longer than this: pending approvals are announced again
const REMIND_MS = 3 * 3600 * 1000; // … but the same ones not more often than this

// What a notification on this computer is called on the hub, or null when it stays here.
export function pushKind(n) {
  if (n.kind === 'test') return 'test';
  if (n.topic === 'approval') return 'approval';
  if (n.kind === 'summary') return n.of; // what was held during this computer's quiet hours
  return ['waiting', 'done', 'failed'].includes(n.kind) ? n.kind : null;
}

export class HubInbox {
  constructor({ sync, edits, inbox, decide, phoneOn = () => true, now = Date.now }) {
    Object.assign(this, { sync, edits, inbox, decide, phoneOn, now });
    this.watching = new Map(); // phone device id → the last inbox it was sent
    this.offlineSince = 0; // 0 = just started
    this.reminded = { set: '', at: -Infinity };
  }

  close() {
    clearTimeout(this.timer);
  }

  get on() {
    return this.sync.signedIn && this.sync.options.approve;
  }

  // SyncEngine.onLive
  handle(type, a, b) {
    if (type === 'state') {
      if (a === 'connected') {
        const long = !this.offlineSince || this.now() - this.offlineSince > AGAIN_AFTER_MS;
        this.offlineSince = 0;
        if (long) this._remind();
      } else {
        this.offlineSince ||= this.now();
        this.watching.clear(); // a phone asks again when it is back
      }
    } else if (type === 'devices') {
      const online = new Set(a.filter((d) => d.online).map((d) => d.id));
      for (const id of this.watching.keys()) if (!online.has(id)) this.watching.delete(id);
    } else if (type === 'options') this.changed();
    else if (type === 'message') this._message(a, b).catch(() => {});
  }

  // ---- what waits ----
  view() {
    const v = this.inbox();
    if (!this.on) return { v: 1, canApprove: false, approvals: [], waiting: v.waiting, tasks: v.tasks, recent: [] };
    const since = new Date(this.now() - RECENT_MS).toISOString();
    const recent = this.edits
      .list()
      .filter((e) => e.state !== 'pending' && e.updatedAt > since)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, RECENT_MAX)
      .map(forPhone);
    return { v: 1, canApprove: true, approvals: v.approvals, waiting: v.waiting, tasks: v.tasks, recent };
  }

  changed() {
    if (!this.watching.size) return;
    this.timer ||= setTimeout(() => {
      this.timer = null;
      const view = this.view();
      for (const id of this.watching.keys()) this._show(id, view);
    }, SEND_MS);
    this.timer.unref?.();
  }

  _show(phone, view) {
    const text = JSON.stringify(view);
    if (this.watching.get(phone) === text) return;
    if (this._send(phone, { t: 'inbox', ...view })) this.watching.set(phone, text);
  }

  _send(to, msg) {
    try {
      return !!this.sync.link?.send(to, msg);
    } catch {
      return false;
    }
  }

  async _message(from, m) {
    if (!m || typeof m !== 'object') return;
    if (m.t === 'inbox?') {
      this.watching.set(from, '');
      return this._show(from, this.view());
    }
    if (typeof m.id !== 'string' || m.id.length > 80 || !/^e_[0-9a-f]{12}$/.test(m.edit)) return;
    if (m.t === 'edit?') {
      const e = this.on && this.edits.get(m.edit);
      return this._send(from, { t: 'edit', id: m.id, ...(e ? { files: editDiff(e) } : { gone: true }) });
    }
    if (m.t !== 'decide') return;
    const reply = (r) => this._send(from, { t: 'decided', id: m.id, ...r });
    if (!this.on) return reply({ ok: false, code: 'off', message: '이 컴퓨터는 휴대폰에서 승인하지 않게 되어 있어요' });
    const e = this.edits.get(m.edit);
    if (!e) return reply({ ok: false, code: 'gone', message: '허락 요청을 찾지 못했어요' });
    if (!['approve', 'reject', 'revert'].includes(m.decision)) return reply({ ok: false, code: 'failed', message: '알 수 없는 답이에요' });
    // A second tap after a lost reply, or somebody else was first: say how it stands.
    const want = { approve: 'applied', reject: 'rejected', revert: 'reverted' }[m.decision];
    if (e.state === want && e.by?.id === from) return reply({ ok: true, approval: forPhone(e) });
    if (e.state !== (m.decision === 'revert' ? 'applied' : 'pending')) return reply({ ok: false, code: 'taken', approval: forPhone(e) });
    const name = this.sync.link?.devices.find((d) => d.id === from)?.name || '휴대폰';
    try {
      reply({ ok: true, approval: forPhone(this.decide(m.edit, m.decision, { id: from, name })) });
    } catch (err) {
      const now = this.edits.get(m.edit);
      reply({ ok: false, code: now?.state === 'conflict' ? 'conflict' : 'failed', message: String(err.message || err).slice(0, 300), ...(now ? { approval: forPhone(now) } : {}) });
    }
  }

  // ---- notifications ----
  // n: a notification of src/notify.js.
  notify(n) {
    if (!n.phone || !this.sync.link?.connected) return false;
    const kind = pushKind(n);
    if (!kind || (kind === 'approval' && !this.on)) return false;
    const count = n.editId || n.kind === 'summary' ? this.edits.list({ state: 'pending' }).length || 1 : 1;
    const ref = n.editId || n.roomId || n.sessionId ? { edit: n.editId, room: n.roomId, session: n.sessionId } : null;
    return this.sync.link.notify(kind, count, ref);
  }

  // Back on after being off: what was left waiting is announced again (M22-4).
  _remind() {
    const pending = this.on ? this.edits.list({ state: 'pending' }) : [];
    if (!pending.length || !this.phoneOn()) return;
    const set = pending.map((e) => e.id).sort().join();
    if (set === this.reminded.set && this.now() - this.reminded.at < REMIND_MS) return;
    this.reminded = { set, at: this.now() };
    this.sync.link?.notify('approval', pending.length, pending.length === 1 ? { edit: pending[0].id, room: pending[0].roomId } : null);
  }
}

function forPhone(e) {
  const s = editSummary(e);
  return { id: s.id, roomId: s.roomId, roomTitle: s.roomTitle, agent: s.agent.name, folder: s.folder, files: s.files, state: s.state, createdAt: s.createdAt, decidedAt: s.state === 'pending' ? null : s.updatedAt, by: s.by?.name || null, ...(s.conflict ? { conflict: s.conflict } : {}) };
}
