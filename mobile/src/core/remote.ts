// 내 차례 and approvals of the account's computers, over the hub's live link (Figma v0.3.0
// M22): works away from home, without pairing. The computer side is src/hubInbox.js.
// The last inbox of each computer is kept, so an approval still shows while it is off.
import type { Approval, FileDiff, Inbox, TaskItem, WaitingItem } from './mac.ts';
import type { LiveDevice, LinkState } from './live.ts';
import type { KV } from './types.ts';
import { pcName } from './answer.ts';
import { newId } from './ids.ts';

type Hub = {
  devicesNow(): LiveDevice[];
  linkState(): LinkState;
  sendTo(device: string, msg: unknown, id: string): boolean;
  onLive(fn: (type: 'state' | 'devices' | 'message' | 'gone', a?: any, b?: any) => void): () => void;
};
export type Box = Inbox & { canApprove: boolean; recent: Approval[]; at: string };
export type Pc = { id: string; name: string; online: boolean; lastSeenAt?: string };
export type RemoteApproval = Approval & { pc: Pc };
export type Decision = 'approve' | 'reject' | 'revert';
// taken: someone answered first. off: that computer isn't on. The rest speak for themselves.
export type Decided = { ok: boolean; code?: 'taken' | 'conflict' | 'off' | 'gone' | 'failed'; message?: string; approval?: Approval };

const KEY = 'remote.inbox';
const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const str = (v: unknown) => (typeof v === 'string' ? v : '');
function cleanApproval(a: any): Approval | null {
  if (!a || typeof a.id !== 'string') return null;
  return { ...a, agent: str(a.agent) || 'AI', roomTitle: str(a.roomTitle), folder: str(a.folder), files: list(a.files).filter((f) => typeof f?.path === 'string') };
}

export class RemoteInbox {
  private boxes: Record<string, Box> = {};
  private asked = new Set<string>();
  private open = new Map<string, { to: string; done: (m: any) => void }>();
  private listeners = new Set<() => void>();
  private hub: Hub;
  private kv: KV;
  private waitMs: number;

  constructor(hub: Hub, kv: KV, { waitMs = 12000 } = {}) {
    this.hub = hub;
    this.kv = kv;
    this.waitMs = waitMs;
    hub.onLive((type, a, b) => {
      if (type === 'state' && a !== 'connected') {
        this.asked.clear();
        for (const o of [...this.open.values()]) o.done(null);
      } else if (type === 'devices') this.devices(a);
      else if (type === 'message') this.message(a, b);
      else if (type === 'gone') this.open.get(b)?.done(null);
    });
  }
  async load() {
    try {
      this.boxes = JSON.parse((await this.kv.get(KEY)) || '{}') || {};
    } catch {}
  }
  async clear() {
    this.boxes = {};
    this.asked.clear();
    await this.kv.remove(KEY);
    this.emit();
  }
  onChange(fn: () => void) {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }
  private emit() {
    for (const fn of this.listeners) fn();
  }
  private save() {
    this.kv.set(KEY, JSON.stringify(this.boxes)).catch(() => {});
    this.emit();
  }

  private devices(all: LiveDevice[]) {
    const online = new Set(all.filter((d) => d.online).map((d) => d.id));
    for (const id of this.asked) if (!online.has(id)) this.asked.delete(id);
    for (const d of all) if (d.role === 'computer' && d.online && !d.me && !this.asked.has(d.id) && this.hub.sendTo(d.id, { t: 'inbox?' }, '')) this.asked.add(d.id);
    // A computer that left the account takes its list with it.
    const gone = all.length ? Object.keys(this.boxes).filter((id) => !all.some((d) => d.id === id)) : [];
    for (const id of gone) delete this.boxes[id];
    if (gone.length) this.save();
  }

  private message(from: string, m: any) {
    if (m?.t === 'inbox') {
      if (this.hub.devicesNow().find((d) => d.id === from)?.role === 'phone') return;
      const approvals = (v: unknown) => list(v).map(cleanApproval).filter((a): a is Approval => !!a);
      this.boxes[from] = {
        canApprove: m.canApprove !== false,
        approvals: approvals(m.approvals),
        recent: approvals(m.recent),
        waiting: list(m.waiting).filter((w) => typeof w?.id === 'string' && typeof w.title === 'string') as WaitingItem[],
        tasks: list(m.tasks).filter((t) => typeof t?.id === 'string' && typeof t.title === 'string') as TaskItem[],
        at: new Date().toISOString(),
      };
      this.save();
    } else if (m?.t === 'decided' || m?.t === 'edit') {
      const o = this.open.get(m.id);
      if (o?.to === from) o.done(m);
    }
  }

  private pc(id: string): Pc {
    const d = this.hub.devicesNow().find((x) => x.id === id);
    return { id, name: pcName(d, this.hub.devicesNow()), online: !!d?.online && this.hub.linkState() === 'connected', lastSeenAt: d?.lastSeenAt };
  }

  // What waits on all computers together.
  inbox() {
    const out = { approvals: [] as RemoteApproval[], waiting: [] as (WaitingItem & { pc: Pc })[], tasks: [] as TaskItem[] };
    for (const [id, box] of Object.entries(this.boxes)) {
      const pc = this.pc(id);
      out.approvals.push(...box.approvals.map((a) => ({ ...a, pc })));
      out.waiting.push(...box.waiting.map((w) => ({ ...w, pc })));
      out.tasks.push(...box.tasks);
    }
    out.approvals.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return out;
  }
  approval(id: string): RemoteApproval | null {
    for (const [dev, box] of Object.entries(this.boxes)) {
      const a = box.recent.find((x) => x.id === id) || box.approvals.find((x) => x.id === id);
      if (a) return { ...a, pc: this.pc(dev) };
    }
    return null;
  }

  private request(to: string, msg: Record<string, unknown>) {
    return new Promise<any>((resolve) => {
      const id = newId('q_');
      const done = (m: any) => {
        clearTimeout(timer);
        this.open.delete(id);
        resolve(m);
      };
      const timer = setTimeout(() => done(null), this.waitMs);
      this.open.set(id, { to, done });
      if (!this.hub.sendTo(to, { ...msg, id }, id)) done(null);
    });
  }

  // The computer does the work and says how it ended. Nothing is queued: when it is off,
  // the person is asked again once it is back.
  async decide(edit: string, decision: Decision): Promise<Decided> {
    const a = this.approval(edit);
    if (!a) return { ok: false, code: 'gone', message: '허락 요청을 찾지 못했어요' };
    const m = await this.request(a.pc.id, { t: 'decide', edit, decision });
    if (!m) return { ok: false, code: 'off', message: `${a.pc.name}에서 대답이 없어요. 켜져 있는지 확인해 주세요.` };
    const next = cleanApproval(m.approval);
    const box = this.boxes[a.pc.id];
    if (next && box && next.state !== 'pending') {
      box.approvals = box.approvals.filter((x) => x.id !== edit);
      box.recent = [next, ...box.recent.filter((x) => x.id !== edit)];
      this.save();
    }
    return { ok: !!m.ok, code: m.code, message: str(m.message), ...(next ? { approval: next } : {}) };
  }

  async diff(edit: string): Promise<FileDiff[]> {
    const a = this.approval(edit);
    const m = a && (await this.request(a.pc.id, { t: 'edit?', edit }));
    if (!m) throw new Error(`${a?.pc.name || '컴퓨터'}에서 대답이 없어요. 켜져 있는지 확인해 주세요.`);
    if (m.gone) throw new Error('바뀔 내용을 찾지 못했어요');
    return list(m.files).map((f) => ({ ...f, path: str(f?.path), lines: list(f?.lines).map((l) => ({ k: l?.k, s: str(l?.s) })) }));
  }
}
