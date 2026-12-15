// Account sync client: the phone side of docs/sync-protocol.md, ported from the
// Mac app's src/sync/engine.js. Local-first: the phone keeps everything; the
// relay only stores encrypted change batches. Per key, the newest hybrid
// logical clock wins, so offline edits on any device merge on their own.
import type { AppStore, Secrets, SettingKey } from './store.ts';
import { SECRET_KEYS, SHARED_KEYS } from './store.ts';
import type { KV, Room } from './types.ts';
import { KDF_DEFAULT, KDF_MIN_ITER, b64, unb64, type Kdf, type SyncCrypto } from './crypto.ts';

const ROOM_SKIP_FIELDS = new Set(['id', 'messages', 'updatedAt']);
const FIELD_RE = /^[A-Za-z][A-Za-z0-9_]{0,40}$/;
const MSG_ID_RE = /^[\w-]{1,80}$/;
const CLOCK_RE = /^[0-9a-z]{9}\.[0-9a-z]{4}\.[\w-]+$/;
const BATCH_BYTES = 2 * 1024 * 1024;

export type SyncRecord = { k: string; t: string; v?: unknown; del?: true };
type Account = {
  server: string;
  username: string;
  accountId: string;
  deviceId: string;
  deviceName: string;
  token: string;
  keyEpoch: number;
  masterKey: string;
  options: { secrets?: boolean };
};
type State = { cursor: number; clocks: Record<string, string>; shadow: Record<string, string> };
export type SyncStatus = { lastSyncAt: string | null; lastError: string | null; syncing: boolean };

// Same rule as the Mac app: plain http only on this device, a home LAN or Tailscale.
export function checkRelayUrl(server: string) {
  let u: URL;
  try {
    u = new URL(String(server));
  } catch {
    throw new Error('동기화 서버 주소가 올바르지 않아요');
  }
  if (u.protocol === 'https:') return;
  if (u.protocol !== 'http:') throw new Error('주소는 http:// 또는 https:// 로 시작해야 해요');
  if (!isPrivateHost(u.hostname)) throw new Error('인터넷에 열린 서버는 https:// 주소만 쓸 수 있어요 (Tailscale·집 Wi-Fi 주소는 http도 돼요)');
}

export function isPrivateHost(hostname: string) {
  const h = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const ip4 = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/)?.slice(1).map(Number);
  return (
    h === 'localhost' || h === '::1' || h.endsWith('.local') || h.endsWith('.ts.net') || !h.includes('.') ||
    !!(ip4 && (ip4[0] === 127 || ip4[0] === 10 || (ip4[0] === 192 && ip4[1] === 168) || (ip4[0] === 172 && ip4[1] >= 16 && ip4[1] <= 31) || (ip4[0] === 100 && ip4[1] >= 64 && ip4[1] <= 127))) ||
    /^f[cd]/.test(h)
  );
}

export function checkPassword(pw: string) {
  const s = String(pw || '');
  if (s.length < 10) throw new Error('비밀번호는 10자 이상이어야 해요');
  if (/^(.)\1+$/.test(s) || /^(0123456789|1234567890|password|qwerty)/i.test(s)) throw new Error('너무 쉬운 비밀번호예요');
}

// Local change detection only (never sent anywhere), so a small fast hash is enough.
function hash(v: unknown) {
  const s = JSON.stringify(v ?? null);
  let h1 = 0xdeadbeef ^ s.length;
  let h2 = 0x41c6ce57 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(36) + (h1 >>> 0).toString(36) + ':' + s.length;
}

type Opts = {
  store: AppStore;
  kv: KV;
  secrets: Secrets;
  crypto: SyncCrypto;
  randomBytes: (n: number) => Uint8Array;
  fetchImpl?: typeof fetch;
  deviceName?: string;
  kdf?: Kdf;
  now?: () => number;
};

export class SyncClient {
  account: Account | null = null;
  state: State = { cursor: 0, clocks: {}, shadow: {} };
  outbox: Record<string, SyncRecord> = {};
  status: SyncStatus = { lastSyncAt: null, lastError: null, syncing: false };
  private hlc = { ms: 0, c: 0 };
  private mk: Uint8Array | null = null;
  private o: Opts;
  private loop = false;
  private running: Promise<void> | null = null;
  private pushTimer: ReturnType<typeof setTimeout> | null = null;
  private statusListeners = new Set<(s: SyncStatus) => void>();

  constructor(o: Opts) {
    this.o = { kdf: KDF_DEFAULT, deviceName: '휴대폰', now: () => Date.now(), fetchImpl: globalThis.fetch, ...o };
  }

  async load() {
    const raw = await this.o.secrets.get('sync.account');
    this.account = raw ? JSON.parse(raw) : null;
    this.mk = this.account ? unb64(this.account.masterKey) : null;
    this.state = JSON.parse((await this.o.kv.get('sync.state')) || 'null') || { cursor: 0, clocks: {}, shadow: {} };
    this.outbox = JSON.parse((await this.o.kv.get('sync.outbox')) || '{}');
    this.o.store.onChange((type, data) => {
      if (data?._silent) return;
      this.local(type, data);
    });
  }

  get signedIn() {
    return !!this.account;
  }
  get options() {
    return { secrets: false, ...(this.account?.options || {}) };
  }
  info() {
    if (!this.account) return { signedIn: false as const, ...this.status };
    const { server, username, deviceId, deviceName } = this.account;
    return { signedIn: true as const, server, username, deviceId, deviceName, options: this.options, pending: Object.keys(this.outbox).length, ...this.status };
  }
  onStatus(fn: (s: SyncStatus) => void) {
    this.statusListeners.add(fn);
    return () => this.statusListeners.delete(fn);
  }
  private setStatus(p: Partial<SyncStatus>) {
    Object.assign(this.status, p);
    for (const fn of this.statusListeners) fn({ ...this.status });
  }

  private async saveState() {
    await this.o.kv.set('sync.state', JSON.stringify(this.state));
    await this.o.kv.set('sync.outbox', JSON.stringify(this.outbox));
  }
  private async saveAccount() {
    await this.o.secrets.set('sync.account', this.account ? JSON.stringify(this.account) : null);
  }

  private async call(method: string, path: string, body?: unknown, token: string | null | undefined = this.account?.token, server = this.account?.server) {
    const res = await this.o.fetchImpl!(new URL(path, server).toString(), {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || `동기화 서버 오류 (${res.status})`), { status: res.status });
    return data;
  }

  // ---------- account ----------
  async logIn({ server, username, password, deviceName }: { server: string; username: string; password: string; deviceName?: string }) {
    return this.signIn({ server, username, password, deviceName, create: false });
  }
  async signUp(o: { server: string; username: string; password: string; deviceName?: string; invite?: string }) {
    return this.signIn({ ...o, create: true });
  }

  private async signIn({ server, username, password, deviceName, create, invite }: { server: string; username: string; password: string; deviceName?: string; create: boolean; invite?: string }) {
    if (this.account) throw new Error('이미 로그인되어 있어요');
    if (!server || !username || !password) throw new Error('서버 주소, 아이디, 비밀번호를 모두 넣어 주세요');
    if (create) checkPassword(password);
    checkRelayUrl(server);
    const base = String(server).trim().replace(/\/+$/, '') + '/';
    const name = (deviceName || this.o.deviceName || '휴대폰').trim().slice(0, 60);
    const C = this.o.crypto;
    let session: any;
    let mk: Uint8Array;
    if (create) {
      const salt = C.randomSalt();
      const { authKey, kek } = await C.deriveKeys(password, salt, this.o.kdf);
      mk = C.newMasterKey();
      session = await this.call('POST', 'v1/accounts', { username, authKey, salt, kdf: this.o.kdf, wrappedKey: C.wrapKey(kek, mk), deviceName: name, invite: invite || undefined }, null, base);
    } else {
      const { salt, kdf } = await this.call('GET', `v1/accounts/${encodeURIComponent(username.trim().toLowerCase())}/salt`, undefined, null, base);
      if (kdf?.alg !== 'pbkdf2-sha256' || !(kdf.iter >= Math.min(KDF_MIN_ITER, this.o.kdf!.iter))) throw new Error('동기화 서버가 안전하지 않은 키 설정을 보냈어요. 주소를 확인해 주세요');
      const { authKey, kek } = await C.deriveKeys(password, salt, kdf);
      session = await this.call('POST', 'v1/sessions', { username: username.trim().toLowerCase(), authKey, deviceName: name }, null, base);
      mk = C.unwrapKey(kek, session.wrappedKey);
    }
    this.account = {
      server: base,
      username: String(username).trim().toLowerCase(),
      accountId: session.accountId,
      deviceId: session.deviceId,
      deviceName: name,
      token: session.token,
      keyEpoch: session.keyEpoch || 1,
      masterKey: b64(mk),
      options: {},
    };
    this.mk = mk;
    await this.saveAccount();
    this.state = { cursor: 0, clocks: {}, shadow: {} };
    this.outbox = {};
    this.scanAll();
    await this.saveState();
    await this.syncNow().catch(() => {});
    return this.info();
  }

  async logOut() {
    this.stop();
    if (this.account) await this.call('DELETE', 'v1/sessions/current').catch(() => {});
    this.account = null;
    this.mk = null;
    await this.saveAccount();
    this.state = { cursor: 0, clocks: {}, shadow: {} };
    this.outbox = {};
    await this.saveState();
    await this.o.store.clearSessions(); // other devices' session copies go; own rooms stay (local-first)
  }

  async setOptions(p: { secrets?: boolean }) {
    if (!this.account) throw new Error('로그인이 필요해요');
    const before = this.options.secrets;
    if (typeof p.secrets === 'boolean') this.account.options.secrets = p.secrets;
    await this.saveAccount();
    if (!before && this.options.secrets) {
      this.scanSettings();
      await this.saveState();
    }
    this.schedulePush();
    return this.options;
  }

  async devices() {
    return (await this.call('GET', 'v1/devices')).devices as { id: string; name: string; lastSeenAt: string; current: boolean }[];
  }

  // ---------- clock ----------
  private tick() {
    const now = this.o.now!();
    if (now > this.hlc.ms) this.hlc = { ms: now, c: 0 };
    else this.hlc.c++;
    return `${this.hlc.ms.toString(36).padStart(9, '0')}.${this.hlc.c.toString(36).padStart(4, '0')}.${this.account?.deviceId || 'local'}`;
  }
  private observe(t: string) {
    const [ms36, c36] = t.split('.');
    const ms = parseInt(ms36, 36);
    const c = parseInt(c36, 36);
    if (ms > this.hlc.ms || (ms === this.hlc.ms && c > this.hlc.c)) this.hlc = { ms, c };
  }

  // ---------- local changes → records ----------
  private put(k: string, v: unknown, del = false) {
    const h = del ? 'del' : hash(v);
    if (this.state.shadow[k] === h) return;
    const t = this.tick();
    this.state.shadow[k] = h;
    this.state.clocks[k] = t;
    this.outbox[k] = del ? { k, t, del: true } : { k, t, v };
  }

  private local(type: string, data: any) {
    if (!this.account) return;
    if (type === 'room') this.scanRoom(data);
    else if (type === 'room-delete') {
      for (const k of Object.keys(this.state.shadow)) if (k.startsWith(`room/${data.id}/`)) delete this.state.shadow[k];
      this.put(`room/${data.id}`, null, true);
    } else if (type === 'settings') this.scanSettings(data.keys);
    else return;
    this.saveState().catch(() => {});
    this.schedulePush();
  }

  private scanRoom(room: Room) {
    const base = `room/${room.id}`;
    if (this.state.shadow[base] === 'del') delete this.state.shadow[base];
    for (const [f, v] of Object.entries(room)) if (!ROOM_SKIP_FIELDS.has(f) && FIELD_RE.test(f)) this.put(`${base}/f/${f}`, v);
    const seen = new Set<string>();
    for (const m of room.messages || []) {
      const k = `${base}/m/${m.id}`;
      seen.add(k);
      this.put(k, m);
      for (const img of m.images || []) this.scanImage(img.id);
    }
    for (const k of Object.keys(this.state.shadow)) {
      if (k.startsWith(`${base}/m/`) && !seen.has(k) && this.state.shadow[k] !== 'del') this.put(k, null, true);
    }
  }

  private scanImage(id: string) {
    const k = `image/${id}`;
    if (this.state.shadow[k]) return;
    // Pictures are read async; queue them on the next push.
    this.pendingImages.add(id);
  }
  private pendingImages = new Set<string>();
  private async flushImages() {
    for (const id of [...this.pendingImages]) {
      this.pendingImages.delete(id);
      const data = await this.o.store.readImage(id);
      if (data) this.put(`image/${id}`, data);
    }
  }

  private syncedSettingKeys(): string[] {
    return [...SHARED_KEYS, ...(this.options.secrets ? SECRET_KEYS : [])];
  }
  private scanSettings(keys?: string[]) {
    const s = this.o.store.getSettings() as Record<string, string | undefined>;
    for (const key of keys || this.syncedSettingKeys()) {
      if (!this.syncedSettingKeys().includes(key)) continue;
      const k = `setting/${key}`;
      if (s[key] == null && !this.state.shadow[k]) continue; // never erase another device's value
      this.put(k, s[key] ?? null);
    }
  }

  scanAll() {
    for (const room of this.o.store.listRooms()) this.scanRoom(room);
    this.scanSettings();
  }

  // ---------- remote records → local data ----------
  private async apply(records: SyncRecord[]) {
    const store = this.o.store;
    const rooms = new Map<string, Room>();
    const touched = new Set<string>();
    const deleted = new Set<string>();
    const settings: Record<string, string | null> = {};
    let settingsChanged = false;
    let sessionsChanged = false;
    const room = (id: string) => {
      if (!rooms.has(id)) {
        const cur = store.getRoom(id);
        rooms.set(id, cur ? { ...cur, messages: [...cur.messages] } : ({ id, messages: [], participants: [] } as unknown as Room));
      }
      return rooms.get(id)!;
    };
    for (const r of records) {
      if (!r || typeof r.k !== 'string' || typeof r.t !== 'string' || !CLOCK_RE.test(r.t)) continue;
      if (parseInt(r.t, 36) > this.o.now!() + 864e5) continue; // clock a day ahead: ignore
      this.observe(r.t);
      const cur = this.state.clocks[r.k];
      if (cur && cur >= r.t) continue;
      const parts = r.k.split('/');
      if (parts[0] === 'room') {
        const id = parts[1];
        if (!/^[\w-]+$/.test(id)) continue;
        const tomb = this.state.clocks[`room/${id}`];
        if (parts.length > 2 && tomb && this.state.shadow[`room/${id}`] === 'del' && tomb > r.t) continue;
        if (parts.length === 2) {
          if (!r.del) continue;
          rooms.delete(id);
          deleted.add(id);
          touched.delete(id);
          for (const k of Object.keys(this.state.shadow)) if (k.startsWith(`room/${id}/`)) delete this.state.shadow[k];
        } else {
          deleted.delete(id);
          if (parts.length !== 4 || !['f', 'm'].includes(parts[2])) continue;
          if (parts[2] === 'f' && (!FIELD_RE.test(parts[3]) || ROOM_SKIP_FIELDS.has(parts[3]))) continue;
          if (parts[2] === 'm' && !MSG_ID_RE.test(parts[3])) continue;
          const v = r.v as any;
          if (parts[2] === 'm' && !r.del && (!v || typeof v !== 'object' || v.id !== parts[3])) continue;
          const rm = room(id);
          if (parts[2] === 'f') (rm as any)[parts[3]] = r.v;
          else {
            const i = rm.messages.findIndex((m) => m.id === parts[3]);
            if (r.del) {
              if (i >= 0) rm.messages.splice(i, 1);
            } else if (i >= 0) rm.messages[i] = v;
            else rm.messages.push(v);
          }
          touched.add(id);
        }
      } else if (parts[0] === 'setting') {
        if (!this.syncedSettingKeys().includes(parts[1]) || (!r.del && r.v != null && typeof r.v !== 'string')) continue;
        settings[parts[1]] = r.del ? null : (r.v as string | null);
        settingsChanged = true;
      } else if (parts[0] === 'image') {
        const v = r.v as any;
        if (!r.del && typeof v?.data === 'string' && /^[\w-]+$/.test(parts[1])) await store.writeImage(parts[1], { mime: String(v.mime || 'image/png'), data: v.data });
      } else if (parts[0] === 'session') {
        if (parts[1] === this.account!.deviceId || parts.length !== 3 || !/^[\w-]+$/.test(parts[1]) || !/^[\w-]+$/.test(parts[2])) continue;
        const id = `r_${parts[1]}__${parts[2]}`;
        const v = r.v as any;
        await store.putSession(r.del || !v || typeof v !== 'object' ? null : v, id);
        sessionsChanged = true;
      } else continue;
      this.state.clocks[r.k] = r.t;
      this.state.shadow[r.k] = r.del ? 'del' : hash(r.v);
      if (this.outbox[r.k] && this.outbox[r.k].t < r.t) delete this.outbox[r.k];
    }
    for (const id of deleted) await store.deleteRoom(id, { silent: true });
    for (const [id, rm] of rooms) {
      if (!touched.has(id)) continue;
      rm.messages.sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || String(a.id).localeCompare(String(b.id)));
      rm.title ??= '대화방';
      rm.participants ??= [];
      rm.updatedAt = rm.messages.at(-1)?.createdAt || new Date(this.o.now!()).toISOString();
      await store.saveRoom(rm, { silent: true, keepUpdatedAt: true });
    }
    if (settingsChanged) await store.saveSettings(settings as Partial<Record<SettingKey, string>>, { silent: true });
    if (sessionsChanged) store.notifySessions();
  }

  // ---------- network ----------
  async push() {
    await this.flushImages();
    const recs = Object.values(this.outbox);
    if (!recs.length || !this.account || !this.mk) return 0;
    const batches: SyncRecord[][] = [];
    let cur: SyncRecord[] = [];
    let size = 0;
    for (const r of recs) {
      const n = JSON.stringify(r).length;
      if (cur.length && size + n > BATCH_BYTES) {
        batches.push(cur);
        cur = [];
        size = 0;
      }
      cur.push(r);
      size += n;
    }
    if (cur.length) batches.push(cur);
    for (const b of batches) {
      const id = 'op_' + b64(this.o.randomBytes(12));
      await this.call('POST', 'v1/ops', { keyEpoch: this.account.keyEpoch || 1, ops: [{ id, blob: this.o.crypto.encryptBatch(this.mk, this.account.accountId, b) }] });
      for (const r of b) if (this.outbox[r.k]?.t === r.t) delete this.outbox[r.k];
      await this.saveState();
    }
    return recs.length;
  }

  async pull({ wait = 0 } = {}) {
    if (!this.account || !this.mk) return;
    let more = true;
    let w = wait;
    while (more) {
      const page = await this.call('GET', `v1/ops?after=${this.state.cursor}${w ? `&wait=${w}` : ''}`);
      w = 0;
      if (page.keyEpoch && page.keyEpoch !== (this.account.keyEpoch || 1)) {
        throw Object.assign(new Error('다른 기기에서 비밀번호를 바꿨어요. 새 비밀번호로 다시 로그인해 주세요'), { status: 401 });
      }
      for (const op of page.ops || []) {
        let recs: unknown;
        try {
          recs = this.o.crypto.decryptBatch(this.mk, this.account.accountId, op.blob);
        } catch {
          recs = []; // unreadable: skip rather than block sync
        }
        await this.apply(Array.isArray(recs) ? (recs as SyncRecord[]) : []);
        this.state.cursor = Math.max(this.state.cursor, op.seq);
      }
      more = !!page.more;
      await this.saveState();
    }
  }

  async syncNow() {
    if (!this.account) throw new Error('로그인이 필요해요');
    if (this.running) return this.running;
    this.setStatus({ syncing: true });
    this.running = (async () => {
      try {
        await this.push();
        await this.pull();
        await this.push();
        this.setStatus({ lastSyncAt: new Date(this.o.now!()).toISOString(), lastError: null });
      } catch (err: any) {
        let msg = err.message;
        if (err.status === 401 && !/비밀번호를 바꿨어요/.test(msg)) msg = '이 휴대폰의 로그인이 끊겼어요. 다시 로그인해 주세요';
        this.setStatus({ lastError: msg });
        throw err;
      } finally {
        this.setStatus({ syncing: false });
        this.running = null;
      }
    })();
    return this.running;
  }

  private schedulePush() {
    if (!this.account) return;
    if (this.pushTimer) clearTimeout(this.pushTimer);
    this.pushTimer = setTimeout(() => this.syncNow().catch(() => {}), 800);
  }

  // While the app is open: long-poll so other devices' changes appear within a second or two.
  start() {
    if (this.loop || !this.account) return;
    this.loop = true;
    (async () => {
      this.syncNow().catch(() => {});
      while (this.loop && this.account) {
        try {
          await this.pull({ wait: 25 });
        } catch {
          await new Promise((r) => setTimeout(r, 10000));
        }
      }
    })();
  }
  stop() {
    this.loop = false;
    if (this.pushTimer) clearTimeout(this.pushTimer);
  }
}
