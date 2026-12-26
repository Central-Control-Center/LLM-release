// Live link to the central hub (docs/hub-protocol.md): one WebSocket per device that
// carries who is online, "something new to sync", and end-to-end encrypted messages
// between the account's own devices. The hub can read none of the message contents.
//
// Events (callbacks): onState(state), onDevices(devices), onOps(last), onMessage(from, obj).
import { encryptBatch, decryptBatch } from './crypto.js';

export const PING_MS = 10000;
const DEAD_MS = 25000; // no pong for this long = the connection is gone
const MAX_BLOB = 880 * 1024;

// The sender and receiver are part of the authenticated data, so the hub can't pass a
// message off as coming from, or meant for, another device.
export const liveAad = (accountId, from, to) => `${accountId}|live|${from}|${to}`;

export class LiveLink {
  constructor({ account, role = 'computer', WebSocketImpl = globalThis.WebSocket, pingMs = PING_MS, onState = () => {}, onDevices = () => {}, onOps = () => {}, onMessage = () => {}, onGone = () => {} }) {
    Object.assign(this, { account, role, WS: WebSocketImpl, pingMs, onState, onDevices, onOps, onMessage, onGone });
    this.mk = Buffer.from(account.masterKey, 'base64url');
    this.state = 'off'; // off | connecting | connected | offline | signed-out
    this.devices = [];
    this.retry = 1000;
    this.statusBlob = null;
  }

  get connected() {
    return this.state === 'connected';
  }
  _set(state) {
    if (this.state === state) return;
    this.state = state;
    this.onState(state);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this._connect();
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
    this.devices = [];
    this._set('off');
  }

  _connect() {
    const { server, token } = this.account;
    const u = new URL('v1/live', server);
    u.protocol = u.protocol.replace('http', 'ws');
    u.searchParams.set('a', token.split('_')[1] || '');
    this._set('connecting');
    let ws;
    try {
      ws = new this.WS(u.toString());
    } catch {
      return this._lost();
    }
    this.ws = ws;
    this.heard = Date.now();
    clearInterval(this.ping);
    this.ping = setInterval(() => {
      if (this.ws !== ws) return;
      if (Date.now() - this.heard > Math.max(DEAD_MS, this.pingMs * 2.5)) return this._lost(ws);
      if (ws.readyState === 1) ws.send('{"type":"ping"}');
    }, this.pingMs);
    this.ping.unref?.();
    ws.onopen = () => ws.send(JSON.stringify({ type: 'hello', token, role: this.role }));
    ws.onmessage = (ev) => this.ws === ws && this._message(ev.data);
    ws.onerror = () => {};
    ws.onclose = (ev) => this._lost(ws, ev?.code);
  }

  _lost(ws = this.ws, code) {
    if (this.ws !== ws) return;
    this.ws = null;
    clearInterval(this.ping);
    try {
      ws?.close();
    } catch {}
    this.devices = [];
    if (code === 4001) {
      this.running = false;
      return this._set('signed-out');
    }
    this._set('offline');
    if (!this.running) return;
    // Spread reconnects out, so a hub restart isn't followed by every device at once.
    this.timer = setTimeout(() => this.running && this._connect(), this.retry * (0.7 + Math.random() * 0.6));
    this.timer.unref?.();
    this.retry = Math.min(this.retry * 2, 30000);
  }

  _message(raw) {
    this.heard = Date.now();
    let m;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    if (m.type === 'ready') {
      this.retry = 1000;
      this._set('connected');
      if (this.lastStatus !== undefined) this.setStatus(this.lastStatus);
      this.onOps(m.last);
    } else if (m.type === 'ops') this.onOps(m.last);
    else if (m.type === 'gone') this.onGone(m.to, m.id);
    else if (m.type === 'presence') {
      this.devices = (m.devices || []).map((d) => ({ ...d, me: d.id === this.account.deviceId, status: d.status ? this._open(d.status, d.id, '*') : null }));
      this.onDevices(this.devices);
    } else if (m.type === 'msg') {
      const obj = this._open(m.blob, m.from, this.account.deviceId);
      if (obj) this.onMessage(m.from, obj);
    }
  }

  _seal(obj, to) {
    return encryptBatch(this.mk, liveAad(this.account.accountId, this.account.deviceId, to), obj);
  }
  _open(blob, from, to) {
    try {
      return decryptBatch(this.mk, liveAad(this.account.accountId, from, to), blob);
    } catch {
      return null; // not from this account's devices, or changed on the way
    }
  }

  // Tell the other devices what this one can do. Kept and sent again after a reconnect.
  setStatus(status) {
    this.lastStatus = status;
    if (this.connected) this.ws.send(JSON.stringify({ type: 'status', blob: status ? this._seal(status, '*') : null }));
  }

  // Wake the account's phones. The hub sees only the kind and the count; what it is about
  // (ref) is sealed for the phone.
  notify(kind, n = 1, ref = null) {
    if (!this.connected || this.ws.readyState !== 1) return false;
    this.ws.send(JSON.stringify({ type: 'notify', kind, n, ...(ref ? { ref: this._seal(ref, '*') } : {}) }));
    return true;
  }

  // → false when it can't be sent now. A device that just went offline comes back as onGone.
  send(to, obj, id = '') {
    if (!this.connected || this.ws.readyState !== 1) return false;
    const blob = this._seal(obj, to);
    if (blob.length > MAX_BLOB) throw Object.assign(new Error('대화가 너무 길어서 보낼 수 없어요'), { code: 'too-long' });
    this.ws.send(JSON.stringify({ type: 'send', to, id, blob }));
    return true;
  }
}
