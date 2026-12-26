// The phone's own copy of everything (local-first). Rooms, pictures and synced
// session snapshots live in a KV store; API keys live in a separate secret store
// (iOS Keychain / Android Keystore via expo-secure-store), never in plain files.
import type { KV, Room, SessionSnapshot } from './types.ts';

export const SECRET_KEYS = ['GEMINI_API_KEY', 'GROQ_API_KEY', 'OPENROUTER_API_KEY', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'HF_TOKEN'] as const;
// INSTRUCTIONS / AI_INSTRUCTIONS: 내 기본 지침 and AI별 기본 지침 (core/rooms.ts), same as the Mac app.
export const SHARED_KEYS = ['OPENAI_BASE_URL', 'INSTRUCTIONS', 'AI_INSTRUCTIONS'] as const;
export type SettingKey = (typeof SECRET_KEYS)[number] | (typeof SHARED_KEYS)[number];
export type Settings = Partial<Record<SettingKey, string>>;

export interface Secrets {
  get(key: string): Promise<string | null>;
  set(key: string, value: string | null): Promise<void>;
}

export type ChangeType = 'room' | 'room-delete' | 'settings' | 'sessions';
type Listener = (type: ChangeType, data: any) => void;

export class AppStore {
  rooms = new Map<string, Room>();
  sessions = new Map<string, SessionSnapshot>();
  settings: Settings = {};
  private listeners = new Set<Listener>();
  private kv: KV;
  private secrets: Secrets;

  constructor(kv: KV, secrets: Secrets) {
    this.kv = kv;
    this.secrets = secrets;
  }

  async load() {
    for (const k of await this.kv.keys('room:')) {
      const raw = await this.kv.get(k);
      if (!raw) continue;
      try {
        const r = JSON.parse(raw) as Room;
        this.rooms.set(r.id, r);
      } catch {}
    }
    for (const k of await this.kv.keys('session:')) {
      try {
        const s = JSON.parse((await this.kv.get(k)) || 'null');
        if (s) this.sessions.set(s.id, s);
      } catch {}
    }
    for (const k of [...SECRET_KEYS, ...SHARED_KEYS]) {
      const v = SECRET_KEYS.includes(k as any) ? await this.secrets.get(k) : await this.kv.get('setting:' + k);
      if (v) this.settings[k] = v;
    }
  }

  onChange(fn: Listener) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit(type: ChangeType, data: unknown) {
    for (const fn of this.listeners) fn(type, data);
  }

  listRooms() {
    return [...this.rooms.values()].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  }
  getRoom(id: string) {
    return this.rooms.get(id) || null;
  }
  // silent: a change that came from sync (don't echo it back out)
  async saveRoom(room: Room, { silent = false, keepUpdatedAt = false } = {}) {
    if (!keepUpdatedAt) room.updatedAt = new Date().toISOString();
    this.rooms.set(room.id, room);
    await this.kv.set('room:' + room.id, JSON.stringify(room));
    this.emit('room', silent ? { ...room, _silent: true } : room);
  }
  async deleteRoom(id: string, { silent = false } = {}) {
    this.rooms.delete(id);
    await this.kv.remove('room:' + id);
    this.emit('room-delete', silent ? { id, _silent: true } : { id });
  }

  getSettings(): Settings {
    return { ...this.settings };
  }
  async saveSettings(patch: Settings, { silent = false } = {}) {
    for (const [k, v] of Object.entries(patch) as [SettingKey, string | null | undefined][]) {
      const val = v ? String(v).trim() : null;
      if (val) this.settings[k] = val;
      else delete this.settings[k];
      if (SECRET_KEYS.includes(k as any)) await this.secrets.set(k, val);
      else if (val) await this.kv.set('setting:' + k, val);
      else await this.kv.remove('setting:' + k);
    }
    this.emit('settings', silent ? { _silent: true, keys: Object.keys(patch) } : { keys: Object.keys(patch) });
  }

  async readImage(id: string) {
    const raw = await this.kv.get('image:' + id);
    return raw ? (JSON.parse(raw) as { mime: string; data: string }) : null;
  }
  async writeImage(id: string, img: { mime: string; data: string }) {
    await this.kv.set('image:' + id, JSON.stringify(img));
  }

  listSessions() {
    return [...this.sessions.values()].sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  }
  async putSession(s: SessionSnapshot | null, id: string) {
    if (s) {
      this.sessions.set(id, { ...s, id });
      await this.kv.set('session:' + id, JSON.stringify({ ...s, id }));
    } else {
      this.sessions.delete(id);
      await this.kv.remove('session:' + id);
    }
  }
  async clearSessions() {
    for (const id of [...this.sessions.keys()]) await this.putSession(null, id);
    this.emit('sessions', {});
  }
  notifySessions() {
    this.emit('sessions', {});
  }
}

export class MemoryKV implements KV {
  map = new Map<string, string>();
  async get(k: string) {
    return this.map.get(k) ?? null;
  }
  async set(k: string, v: string) {
    this.map.set(k, v);
  }
  async remove(k: string) {
    this.map.delete(k);
  }
  async keys(prefix: string) {
    return [...this.map.keys()].filter((k) => k.startsWith(prefix));
  }
}
export class MemorySecrets implements Secrets {
  map = new Map<string, string>();
  async get(k: string) {
    return this.map.get(k) ?? null;
  }
  async set(k: string, v: string | null) {
    if (v) this.map.set(k, v);
    else this.map.delete(k);
  }
}
