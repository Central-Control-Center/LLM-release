// Live link to the central hub: the phone side of docs/hub-protocol.md, ported from the
// Mac app's src/sync/live.js. One WebSocket carries who is online, "something new to sync"
// and messages between the account's own devices, sealed with the account key.
import type { SyncCrypto } from './crypto.ts';

export type LinkState = 'off' | 'connecting' | 'connected' | 'offline' | 'signed-out';
export type ComputerAi = { id: string; name: string; state: 'ready' | 'login' | 'limit'; model?: string };
export type DeviceStatus = { answer: boolean; ais: ComputerAi[] };
export type LiveDevice = { id: string; name: string; role: 'computer' | 'phone'; online: boolean; since?: string; lastSeenAt?: string; push?: boolean; me: boolean; status: DeviceStatus | null };

const PING_MS = 10000;
const DEAD_MS = 25000;
const MAX_BLOB = 880 * 1024;
export const liveAad = (accountId: string, from: string, to: string) => `${accountId}|live|${from}|${to}`;

type Opts = {
  account: { server: string; token: string; accountId: string; deviceId: string };
  masterKey: Uint8Array;
  crypto: SyncCrypto;
  WebSocketImpl?: any;
  pingMs?: number;
  onState?: (s: LinkState) => void;
  onDevices?: (d: LiveDevice[]) => void;
  onOps?: (last: number) => void;
  onMessage?: (from: string, m: any) => void;
  onGone?: (to: string, id: string) => void;
};

export class LiveLink {
  state: LinkState = 'off';
  devices: LiveDevice[] = [];
  private o: Opts;
  private ws: any = null;
  private running = false;
  private retry = 1000;
  private heard = 0;
  private timer: any;
  private ping: any;

  constructor(o: Opts) {
    this.o = o;
  }
  get connected() {
    return this.state === 'connected';
  }
  private set(state: LinkState) {
    if (this.state === state) return;
    this.state = state;
    this.o.onState?.(state);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.connect();
  }
  stop() {
    this.running = false;
    clearTimeout(this.timer);
    clearInterval(this.ping);
    const ws = this.ws;
    this.ws = null;
    try {
      ws?.close();
    } catch {}
    this.set('off');
  }

  private connect() {
    const { server, token } = this.o.account;
    const url = `${server.replace(/^http/, 'ws').replace(/\/+$/, '')}/v1/live?a=${encodeURIComponent(token.split('_')[1] || '')}`;
    this.set('connecting');
    let ws: any;
    try {
      ws = new (this.o.WebSocketImpl || (globalThis as any).WebSocket)(url);
    } catch {
      return this.lost(this.ws);
    }
    this.ws = ws;
    this.heard = Date.now();
    const pingMs = this.o.pingMs || PING_MS;
    clearInterval(this.ping);
    this.ping = setInterval(() => {
      if (this.ws !== ws) return;
      if (Date.now() - this.heard > Math.max(DEAD_MS, pingMs * 2.5)) return this.lost(ws);
      if (ws.readyState === 1) ws.send('{"type":"ping"}');
    }, pingMs);
    ws.onopen = () => ws.send(JSON.stringify({ type: 'hello', token, role: 'phone' }));
    ws.onmessage = (ev: any) => this.ws === ws && this.message(ev.data);
    ws.onerror = () => {};
    ws.onclose = (ev: any) => this.lost(ws, ev?.code);
  }

  private lost(ws: any, code?: number) {
    if (this.ws !== ws) return;
    this.ws = null;
    clearInterval(this.ping);
    try {
      ws?.close();
    } catch {}
    if (code === 4001) {
      this.running = false;
      return this.set('signed-out');
    }
    this.set('offline');
    if (!this.running) return;
    this.timer = setTimeout(() => this.running && this.connect(), this.retry * (0.7 + Math.random() * 0.6));
    this.retry = Math.min(this.retry * 2, 30000);
  }

  private message(raw: string) {
    this.heard = Date.now();
    let m: any;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    if (m.type === 'ready') {
      this.retry = 1000;
      this.set('connected');
      this.o.onOps?.(m.last);
    } else if (m.type === 'ops') this.o.onOps?.(m.last);
    else if (m.type === 'gone') this.o.onGone?.(m.to, m.id);
    else if (m.type === 'presence') {
      this.devices = (m.devices || []).map((d: any) => ({ ...d, me: d.id === this.o.account.deviceId, status: d.status ? this.open(d.status, d.id, '*') : null }));
      this.o.onDevices?.(this.devices);
    } else if (m.type === 'msg') {
      const obj = this.open(m.blob, m.from, this.o.account.deviceId);
      if (obj) this.o.onMessage?.(m.from, obj);
    }
  }
  private open(blob: string, from: string, to: string): any {
    try {
      return this.o.crypto.decryptBatch(this.o.masterKey, liveAad(this.o.account.accountId, from, to), blob);
    } catch {
      return null; // not from this account's devices, or changed on the way
    }
  }

  // → false when it can't be sent now.
  send(to: string, obj: unknown, id = '') {
    if (!this.connected || this.ws?.readyState !== 1) return false;
    const blob = this.o.crypto.encryptBatch(this.o.masterKey, liveAad(this.o.account.accountId, this.o.account.deviceId, to), obj as any);
    if (blob.length > MAX_BLOB) throw Object.assign(new Error('대화가 너무 길어서 보낼 수 없어요'), { code: 'too-long' });
    this.ws.send(JSON.stringify({ type: 'send', to, id, blob }));
    return true;
  }
}
