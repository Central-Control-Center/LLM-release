// "바깥에서 들어오기" (Figma v0.3.0 screens 23–23-2): keeps one outbound WebSocket to
// the public relay (relay-worker/) so AIs on the internet (Claude Duet, Muse…) can
// reach this app's room MCP. The relay forwards requests; this side checks the room
// key (only 'outside' keys pass) and answers. Off by default.
//
// The install's relay identity (appId + secret) lives in data/outside-app.json (0600),
// device-local. The relay only keeps the secret's SHA-256.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const DEFAULT_RELAY = process.env.LLMCC_OUTSIDE_RELAY || 'https://relay.llm-control-center.project-hh.com';
const PING_MS = 25000;

export function checkRelay(url) {
  let u;
  try {
    u = new URL(String(url || '').trim());
  } catch {
    throw new Error('중계 서버 주소를 읽지 못했어요');
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) throw new Error('중계 서버는 https 주소만 쓸 수 있어요');
  if (u.username || u.password || u.search || u.hash) throw new Error('중계 서버 주소에는 경로나 아이디를 넣지 말아 주세요');
  return u.origin;
}

export class OutsideLink {
  constructor({ dir, keys, mcp, WebSocketImpl = globalThis.WebSocket }) {
    this.file = path.join(dir, 'outside-app.json');
    this.keys = keys;
    this.mcp = mcp;
    this.WS = WebSocketImpl;
    this.ws = null;
    this.state = 'off'; // off | connecting | connected | error
    this.error = '';
    this.retry = 1000;
    this.timer = null;
  }

  identity() {
    try {
      const d = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (d.appId && d.secret) return d;
    } catch {}
    const d = { appId: crypto.randomBytes(16).toString('base64url'), secret: crypto.randomBytes(32).toString('base64url') };
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(d), { mode: 0o600 });
    return d;
  }

  relay() {
    return checkRelay(this.keys.outside().relay || DEFAULT_RELAY);
  }

  // The address an outside AI uses: <relay>/a/<appId>/mcp/k/<key>
  publicBase() {
    return `${this.relay()}/a/${this.identity().appId}`;
  }

  info() {
    const o = this.keys.outside();
    let relay = '';
    try {
      relay = this.relay();
    } catch {}
    return { enabled: o.enabled, relay, custom: !!o.relay, defaultRelay: DEFAULT_RELAY, state: this.state, ...(this.error ? { error: this.error } : {}), ...(this.since ? { since: this.since } : {}) };
  }

  start() {
    this.stop();
    if (!this.keys.outside().enabled) return;
    if (!this.WS) {
      this.state = 'error';
      this.error = '이 버전의 Node에는 WebSocket이 없어요 (Node 22 이상 필요)';
      return;
    }
    this._connect();
  }

  stop() {
    clearTimeout(this.timer);
    clearInterval(this.ping);
    this.timer = null;
    const ws = this.ws;
    this.ws = null;
    try {
      ws?.close();
    } catch {}
    this.state = 'off';
    this.error = '';
    this.since = undefined;
  }

  _connect() {
    let url;
    try {
      url = this.relay().replace(/^http/, 'ws') + '/connect?app=' + encodeURIComponent(this.identity().appId);
    } catch (err) {
      this.state = 'error';
      this.error = err.message;
      return;
    }
    this.state = 'connecting';
    const ws = new this.WS(url);
    this.ws = ws;
    ws.onopen = () => ws.send(JSON.stringify({ type: 'hello', secret: this.identity().secret }));
    ws.onmessage = (ev) => this._onMessage(ws, ev.data);
    ws.onerror = () => {
      this.error = '중계 서버에 연결하지 못했어요';
    };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      clearInterval(this.ping);
      this.state = 'error';
      if (ev?.code === 4003) this.error = '중계 서버가 이 앱을 알아보지 못했어요';
      else if (!this.error) this.error = '중계 서버와 연결이 끊겼어요';
      this.timer = setTimeout(() => this.keys.outside().enabled && this._connect(), this.retry);
      this.timer.unref?.();
      this.retry = Math.min(this.retry * 2, 60000);
    };
  }

  async _onMessage(ws, raw) {
    let msg;
    try {
      msg = JSON.parse(typeof raw === 'string' ? raw : Buffer.from(raw).toString('utf8'));
    } catch {
      return;
    }
    if (msg.type === 'ready') {
      this.state = 'connected';
      this.error = '';
      this.retry = 1000;
      this.since = new Date().toISOString();
      clearInterval(this.ping);
      this.ping = setInterval(() => ws.readyState === 1 && ws.send(JSON.stringify({ type: 'ping' })), PING_MS);
      this.ping.unref?.();
      return;
    }
    if (msg.type !== 'req') return;
    const source = 'relay:' + String(msg.headers?.['x-llmcc-client'] || '');
    let res;
    try {
      res = await this.mcp.handle({ method: msg.method, path: msg.path, headers: msg.headers || {}, body: msg.body || '' }, 'outside', source);
    } catch (err) {
      res = { status: 500, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ error: err.message }) };
    }
    if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'res', id: msg.id, ...res }));
  }
}
