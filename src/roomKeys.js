// 방 주소 (room MCP address), Figma v0.3.0 screens 22–23.
//
// An AI such as Claude Code or Claude Duet gets its own entry key for one room and
// joins that room by itself over MCP, without copy & paste. Rules:
//   - one key = one room + one AI name. The key is shown once; only its SHA-256 is kept.
//   - 'read' keys can read, 'write' keys can also post (at most WRITES_PER_HOUR an hour).
//   - 'local' keys work only on this computer (127.0.0.1); 'outside' keys work only
//     through the relay (src/outside.js), and only while 바깥에서 들어오기 is on.
//   - keys end (expiresAt), can be paused, and can be revoked at once.
//   - wrong keys: from the 5th miss in a row, the source is blocked for a minute.
// Keys and the 30-day log are device-local (never synced).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const KEY_PREFIX = 'lcc_rk_';
export const WRITES_PER_HOUR = 30;
export const LOG_DAYS = 30;
export const MAX_FAILS = 5;
export const BLOCK_MS = 60 * 1000;
export const DAYS = [1, 7, 30];
export const SCOPES = ['new', 'recent', 'all']; // which messages the AI may read
export const RECENT_LIMIT = 50;
const LOG_MAX = 1000;

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

export class RoomKeyStore {
  constructor(file, { now = () => Date.now() } = {}) {
    this.file = file;
    this.now = now;
    this.fails = new Map(); // source -> { n, until }
    this.data = { keys: [], log: [], outside: { enabled: false } };
    try {
      const d = JSON.parse(fs.readFileSync(file, 'utf8'));
      this.data = { keys: Array.isArray(d.keys) ? d.keys : [], log: Array.isArray(d.log) ? d.log : [], outside: d.outside && typeof d.outside === 'object' ? d.outside : { enabled: false } };
    } catch {}
  }

  _save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  // What the UI sees: never the hash.
  view(k) {
    const { hash, writes, ...rest } = k;
    const t = this.now();
    const state = k.paused ? 'paused' : Date.parse(k.expiresAt) <= t ? 'expired' : 'active';
    return { ...rest, state, writesLastHour: (writes || []).filter((w) => t - w < 3600e3).length };
  }

  list(roomId) {
    return this.data.keys.filter((k) => !roomId || k.roomId === roomId).map((k) => this.view(k));
  }

  // afterId: the key reads only messages after this one (set by the caller from `scope`).
  create({ roomId, name, where = 'local', perm = 'write', scope = 'recent', days = 7, afterId = null }) {
    const clean = String(name || '').trim().slice(0, 40);
    if (!roomId) throw new Error('방을 찾지 못했어요');
    if (!clean) throw new Error('AI 이름을 넣어 주세요');
    if (!['local', 'outside'].includes(where)) throw new Error('어디서 들어오는지 골라 주세요');
    if (!['read', 'write'].includes(perm)) throw new Error('할 수 있는 일을 골라 주세요');
    if (!SCOPES.includes(scope)) throw new Error('읽을 수 있는 글을 골라 주세요');
    if (!DAYS.includes(Number(days))) throw new Error('기간은 1일, 7일, 30일 중에서 골라요');
    if (where === 'outside' && !this.data.outside.enabled) throw new Error('설정 › 방 주소와 보안에서 "바깥에서 들어오기"를 먼저 켜 주세요');
    const secret = KEY_PREFIX + crypto.randomBytes(24).toString('base64url');
    const t = this.now();
    const k = {
      id: 'rk_' + crypto.randomBytes(6).toString('hex'),
      roomId,
      name: clean,
      where,
      perm,
      scope,
      ...(afterId ? { afterId } : {}),
      createdAt: new Date(t).toISOString(),
      expiresAt: new Date(t + Number(days) * 86400e3).toISOString(),
      paused: false,
      hint: secret.slice(-2),
      hash: sha(secret),
      writes: [],
    };
    this.data.keys.push(k);
    this._log(k, 'created');
    this._save();
    return { key: this.view(k), secret };
  }

  update(id, { paused }) {
    const k = this.data.keys.find((x) => x.id === id);
    if (!k) return null;
    if (typeof paused === 'boolean' && k.paused !== paused) {
      k.paused = paused;
      this._log(k, paused ? 'paused' : 'resumed');
    }
    this._save();
    return this.view(k);
  }

  revoke(id) {
    const k = this.data.keys.find((x) => x.id === id);
    if (!k) return false;
    this.data.keys = this.data.keys.filter((x) => x.id !== id);
    this._log(k, 'revoked');
    this._save();
    return true;
  }

  revokeAll(roomId) {
    const gone = this.data.keys.filter((k) => !roomId || k.roomId === roomId);
    this.data.keys = this.data.keys.filter((k) => roomId && k.roomId !== roomId);
    for (const k of gone) this._log(k, 'revoked');
    this._save();
    return gone.length;
  }

  outside() {
    return { enabled: !!this.data.outside.enabled, relay: this.data.outside.relay || '' };
  }

  setOutside(patch) {
    if (typeof patch.enabled === 'boolean') this.data.outside.enabled = patch.enabled;
    if (patch.relay !== undefined) this.data.outside.relay = String(patch.relay || '').trim();
    this._save();
    return this.outside();
  }

  // Check a key from a request. via: 'local' (direct to this computer) or 'outside' (relay).
  // Returns { key } or { error, status }.
  check(secret, { via = 'local', source = via } = {}) {
    const t = this.now();
    const f = this.fails.get(source);
    if (f && f.until > t) return { status: 429, error: '키가 여러 번 틀려서 잠깐 막았어요. 1분 뒤에 다시 해 주세요.' };
    const s = String(secret || '');
    const h = s.startsWith(KEY_PREFIX) ? sha(s) : '';
    const k = h && this.data.keys.find((x) => crypto.timingSafeEqual(Buffer.from(x.hash), Buffer.from(h)));
    if (!k) {
      const n = (f?.n || 0) + 1;
      this.fails.set(source, { n, until: n >= MAX_FAILS ? t + BLOCK_MS : 0 });
      this._log(null, 'blocked', { why: s ? '키가 맞지 않아요' : '키가 없어요', via });
      this._save();
      return { status: 401, error: '방 주소 키가 맞지 않아요' };
    }
    this.fails.delete(source);
    if (k.where !== via) {
      this._log(k, 'blocked', { why: k.where === 'local' ? '내 컴퓨터 키를 바깥에서 씀' : '바깥 키를 내 컴퓨터에서 씀', via });
      this._save();
      return { status: 403, error: k.where === 'local' ? '이 키는 이 컴퓨터 안에서만 쓸 수 있어요' : '이 키는 바깥 주소로만 쓸 수 있어요' };
    }
    if (via === 'outside' && !this.data.outside.enabled) return { status: 403, error: '바깥에서 들어오기가 꺼져 있어요' };
    if (k.paused) {
      this._log(k, 'blocked', { why: '멈춘 키' });
      this._save();
      return { status: 403, error: '이 키는 멈춰 있어요. 방에서 "다시 켜기"를 눌러야 들어올 수 있어요.' };
    }
    if (Date.parse(k.expiresAt) <= t) {
      this._log(k, 'blocked', { why: '기간 끝' });
      this._save();
      return { status: 401, error: '이 키는 기간이 끝났어요. 방에서 새 주소를 만들어 주세요.' };
    }
    return { key: k };
  }

  // Before a post: write permission and the hourly cap. Records the write when allowed.
  allowWrite(k) {
    const t = this.now();
    if (k.perm !== 'write') {
      this._log(k, 'blocked', { why: '읽기만 키로 글쓰기' });
      this._save();
      return { status: 403, error: '이 키는 읽기만 할 수 있어요' };
    }
    k.writes = (k.writes || []).filter((w) => t - w < 3600e3);
    if (k.writes.length >= WRITES_PER_HOUR) {
      this._log(k, 'blocked', { why: `한 시간 ${WRITES_PER_HOUR}개를 넘음` });
      this._save();
      return { status: 429, error: `한 시간에 ${WRITES_PER_HOUR}개까지 쓸 수 있어요. 조금 뒤에 다시 써 주세요.` };
    }
    k.writes.push(t);
    return { ok: true };
  }

  touch(k, action) {
    k.lastSeenAt = new Date(this.now()).toISOString();
    if (action) {
      k.lastAction = action;
      this._log(k, action);
    }
    this._save();
  }

  _log(k, action, extra = {}) {
    const cut = this.now() - LOG_DAYS * 86400e3;
    this.data.log = this.data.log.filter((e) => Date.parse(e.at) >= cut).slice(-LOG_MAX + 1);
    this.data.log.push({ at: new Date(this.now()).toISOString(), action, ...(k ? { keyId: k.id, roomId: k.roomId, name: k.name } : {}), ...extra });
  }

  log(limit = 100) {
    return this.data.log.slice(-limit).reverse();
  }
}

export { sha as hashKey };
