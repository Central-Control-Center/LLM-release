// 방 주소 (Figma v0.3.0 22–23): room keys, room MCP, and the outside relay link.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import { createApp } from '../server.js';
import { RoomKeyStore, WRITES_PER_HOUR, MAX_FAILS } from '../src/roomKeys.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'llmcc-rk-'));

function raw(port, { method = 'GET', path: p = '/', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data, json: () => JSON.parse(data) }));
    });
    req.on('error', reject);
    req.end(body);
  });
}
const apiCall = (port, method, p, body) => raw(port, { method, path: p, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
let rpcId = 0;
const rpc = (port, p, method, params, headers = {}) =>
  raw(port, { method: 'POST', path: p, headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }) });
const toolText = (r) => JSON.parse(r.json().result.content[0].text);

async function listen(opts = {}) {
  const app = createApp({ dataDir: tmp(), home: tmp(), available: async () => [], chatFn: async () => 'ok', livePoll: false, syncLive: false, ...opts });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  return { ...app, port: app.server.address().port };
}

async function roomWithKey(port, keyBody = {}) {
  const room = (await apiCall(port, 'POST', '/api/rooms', { title: '기획 방', autoParticipants: false, rules: '결론부터 쓰기' })).json();
  await apiCall(port, 'POST', `/api/rooms/${room.id}/messages`, { content: '화면 3개 만들어 줘', respond: 'none' });
  const made = await apiCall(port, 'POST', `/api/rooms/${room.id}/keys`, { name: 'Claude Code', where: 'local', perm: 'write', scope: 'all', days: 7, ...keyBody });
  return { room, made };
}

test('key store keeps only a hash, checks where/paused/expiry, and caps writes', () => {
  let now = Date.parse('2026-12-19T00:00:00Z');
  const file = path.join(tmp(), 'k.json');
  const ks = new RoomKeyStore(file, { now: () => now });
  const { key, secret } = ks.create({ roomId: 'r1', name: 'Claude Code', days: 7 });
  assert.match(secret, /^lcc_rk_/);
  assert.ok(!fs.readFileSync(file, 'utf8').includes(secret), 'secret never written to disk');
  assert.equal(key.hash, undefined);
  assert.ok(ks.check(secret).key);
  assert.equal(ks.check(secret, { via: 'outside' }).status, 403); // local key from outside
  assert.throws(() => ks.create({ roomId: 'r1', name: 'Duet', where: 'outside' }), /바깥에서 들어오기/);
  ks.update(key.id, { paused: true });
  assert.equal(ks.check(secret).status, 403);
  ks.update(key.id, { paused: false });
  const k = ks.check(secret).key;
  for (let i = 0; i < WRITES_PER_HOUR; i++) assert.ok(ks.allowWrite(k).ok);
  assert.equal(ks.allowWrite(k).status, 429);
  now += 3601e3;
  assert.ok(ks.allowWrite(k).ok);
  now += 8 * 86400e3;
  assert.equal(ks.check(secret).status, 401); // expired
  assert.equal(ks.list()[0].state, 'expired');
  // wrong keys: blocked from the 5th miss for a minute
  for (let i = 0; i < MAX_FAILS; i++) assert.equal(ks.check('lcc_rk_nope', { source: 'x' }).status, 401);
  assert.equal(ks.check(secret, { source: 'x' }).status, 429);
  assert.ok(ks.log().some((e) => e.action === 'blocked'));
  assert.ok(ks.revoke(key.id));
  assert.equal(ks.check(secret, { source: 'y' }).status, 401);
});

test('an AI joins a room over MCP, reads, waits and posts under its own name', async () => {
  const { server, port, store } = await listen();
  try {
    const { room, made } = await roomWithKey(port);
    assert.equal(made.status, 201);
    const { secret, url, key } = made.json();
    assert.equal(url, `http://127.0.0.1:${port}/mcp/r/${room.id}`);
    const auth = { authorization: `Bearer ${secret}` };
    const p = `/mcp/r/${room.id}`;

    assert.equal((await rpc(port, p, 'initialize', { protocolVersion: '2025-06-18' })).status, 401);
    const init = await rpc(port, p, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } }, auth);
    assert.equal(init.json().result.protocolVersion, '2025-06-18');
    assert.equal((await raw(port, { method: 'POST', path: p, headers: { 'content-type': 'application/json', ...auth }, body: '{"jsonrpc":"2.0","method":"notifications/initialized"}' })).status, 202);
    const tools = (await rpc(port, p, 'tools/list', {}, auth)).json().result.tools.map((t) => t.name);
    assert.deepEqual(tools, ['room_context', 'read_messages', 'wait_for_turn', 'post_message']);

    const ctx = toolText(await rpc(port, p, 'tools/call', { name: 'room_context', arguments: {} }, auth));
    assert.equal(ctx.you.name, 'Claude Code');
    assert.deepEqual(ctx.rules, ['결론부터 쓰기']);
    const read = toolText(await rpc(port, p, 'tools/call', { name: 'read_messages', arguments: {} }, auth));
    assert.ok(read.messages.some((m) => m.from === '사용자' && m.content === '화면 3개 만들어 줘'));

    // wait_for_turn returns when someone else writes
    const last = read.messages.at(-1).id;
    const waiting = rpc(port, p, 'tools/call', { name: 'wait_for_turn', arguments: { after: last, seconds: 5 } }, auth);
    await new Promise((r) => setTimeout(r, 150));
    await apiCall(port, 'POST', `/api/rooms/${room.id}/messages`, { content: '화면 1 맡아 줘', respond: 'none' });
    const woke = toolText(await waiting);
    assert.equal(woke.messages.at(-1).content, '화면 1 맡아 줘');

    const posted = toolText(await rpc(port, p, 'tools/call', { name: 'post_message', arguments: { content: '화면 1 맡을게요' } }, auth));
    assert.ok(posted.ok);
    const saved = store.getRoom(room.id).messages.find((m) => m.id === posted.id);
    assert.equal(saved.author.name, 'Claude Code');
    assert.equal(saved.via, 'mcp');
    assert.ok(store.getRoom(room.id).messages.some((m) => m.author.type === 'system' && /방 주소로 들어왔어요/.test(m.content)));

    // the key in the address works too; another room's address doesn't
    const viaPath = await rpc(port, `/mcp/k/${secret}`, 'tools/call', { name: 'room_context', arguments: {} });
    assert.equal(viaPath.status, 200);
    assert.equal((await rpc(port, '/mcp/r/other-room', 'tools/list', {}, auth)).status, 403);

    // browsers are refused even with the key
    assert.equal((await rpc(port, p, 'tools/list', {}, { ...auth, origin: 'https://evil.example' })).status, 403);

    // pause → blocked, disconnect → gone
    assert.equal((await apiCall(port, 'PATCH', `/api/roomkeys/${key.id}`, { paused: true })).json().state, 'paused');
    assert.equal((await rpc(port, p, 'tools/list', {}, auth)).status, 403);
    assert.equal((await apiCall(port, 'DELETE', `/api/roomkeys/${key.id}`)).status, 200);
    assert.equal((await rpc(port, p, 'tools/list', {}, auth)).status, 401);
    const all = (await apiCall(port, 'GET', '/api/roomkeys')).json();
    assert.equal(all.keys.length, 0);
    assert.ok(all.log.some((e) => e.action === 'revoked' && e.roomTitle === '기획 방'));
  } finally {
    server.close();
  }
});

test('read-only keys cannot post, and scope "new" hides older messages', async () => {
  const { server, port, store } = await listen();
  try {
    const { room, made } = await roomWithKey(port, { name: 'Claude Duet', perm: 'read', scope: 'new' });
    const { secret } = made.json();
    const auth = { authorization: `Bearer ${secret}` };
    const p = `/mcp/r/${room.id}`;
    const tools = (await rpc(port, p, 'tools/list', {}, auth)).json().result.tools.map((t) => t.name);
    assert.ok(!tools.includes('post_message'));
    const res = (await rpc(port, p, 'tools/call', { name: 'post_message', arguments: { content: '안녕' } }, auth)).json().result;
    assert.equal(res.isError, true);
    assert.ok(store.getRoom(room.id).messages.some((m) => /글쓰기를 막았어요/.test(m.content)));
    const read = toolText(await rpc(port, p, 'tools/call', { name: 'read_messages', arguments: {} }, auth));
    assert.ok(!read.messages.some((m) => m.content === '화면 3개 만들어 줘'));
  } finally {
    server.close();
  }
});

// Minimal stand-in for the relay: drives the app's outbound socket like relay-worker/ does.
class FakeRelaySocket extends EventEmitter {
  static last = null;
  constructor(url) {
    super();
    this.url = url;
    this.readyState = 1;
    this.sent = [];
    FakeRelaySocket.last = this;
    setTimeout(() => this.onopen?.(), 0);
  }
  send(data) {
    const msg = JSON.parse(data);
    this.sent.push(msg);
    if (msg.type === 'hello') setTimeout(() => this.onmessage?.({ data: JSON.stringify({ type: 'ready' }) }), 0);
    if (msg.type === 'res') this.emit('res', msg);
  }
  close() {
    this.readyState = 3;
  }
  request(req) {
    return new Promise((resolve) => {
      const id = String(Math.random());
      this.on('res', (m) => m.id === id && resolve(m));
      this.onmessage({ data: JSON.stringify({ type: 'req', id, ...req }) });
    });
  }
}

test('outside keys only work through the relay, after 바깥에서 들어오기 is on', async () => {
  const { server, port, roomMcp, outside } = await listen({ outsideWebSocket: FakeRelaySocket });
  try {
    const room = (await apiCall(port, 'POST', '/api/rooms', { title: '바깥 방', autoParticipants: false })).json();
    assert.equal((await apiCall(port, 'POST', `/api/rooms/${room.id}/keys`, { name: 'Claude Duet', where: 'outside', perm: 'read' })).status, 400);
    assert.equal((await apiCall(port, 'PUT', '/api/roomkeys/outside', { relay: 'http://relay.example' })).status, 400); // https only
    const on = (await apiCall(port, 'PUT', '/api/roomkeys/outside', { enabled: true, relay: 'https://relay.example' })).json();
    assert.equal(on.enabled, true);
    await new Promise((r) => setTimeout(r, 20));
    const ws = FakeRelaySocket.last;
    assert.match(ws.url, /^wss:\/\/relay\.example\/connect\?app=/);
    assert.equal(ws.sent[0].type, 'hello');
    assert.equal((await apiCall(port, 'GET', '/api/roomkeys/outside')).json().state, 'connected');

    const made = (await apiCall(port, 'POST', `/api/rooms/${room.id}/keys`, { name: 'Claude Duet', where: 'outside', perm: 'read', days: 30 })).json();
    assert.match(made.url, /^https:\/\/relay\.example\/a\/[\w-]+\/mcp\/k\/lcc_rk_/);
    const keyPath = new URL(made.url).pathname.replace(/^\/a\/[^/]+/, '');
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'room_context', arguments: {} } });
    const res = await ws.request({ method: 'POST', path: keyPath, headers: { 'content-type': 'application/json' }, body });
    assert.equal(res.status, 200);
    assert.equal(JSON.parse(JSON.parse(res.body).result.content[0].text).you.permission, '읽기만');
    // the same outside key straight to this computer is refused
    assert.equal((await rpc(port, keyPath, 'tools/list', {})).status, 403);
    // turning it off closes the link and blocks outside keys
    await apiCall(port, 'PUT', '/api/roomkeys/outside', { enabled: false });
    assert.equal(ws.readyState, 3);
    assert.equal(outside.info().state, 'off');
    const off = await roomMcp.handle({ method: 'POST', path: keyPath, headers: { 'content-type': 'application/json' }, body }, 'outside', 'relay:t');
    assert.equal(off.status, 403);
  } finally {
    server.close();
  }
});
