// Figma v0.3.0 18–21: nicknames, 진행 방식, 공동 진행 담당, AI끼리 넘기기, 승인 요청,
// AI 상태, webhook delivery.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';
import { RoomRunner, makeRoom, parseActions, pickLead, systemPromptFor } from '../src/rooms.js';
import { aiStatus, QUIET_MS } from '../src/aiStatus.js';
import { deliverTurn, saveHook, hookPrefs, MAX_FAILS } from '../src/hooks.js';
import { createApp } from '../server.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'llmcc-team-'));
const nameIn = (req) => req.system.match(/"(.+?)"/)[1];

test('nickname shows instead of the LLM name; no rank words in prompts', () => {
  const room = makeRoom({ participants: [{ name: '클듀', llm: 'Claude', autonomy: 'ask' }, { name: 'Gemini' }] });
  const [a, b] = room.participants;
  assert.equal(a.name, '클듀');
  assert.equal(a.llm, 'Claude');
  assert.equal(a.autonomy, 'ask');
  assert.equal(b.autonomy, 'auto');
  const sys = systemPromptFor(room, a);
  assert.match(sys, /당신의 이름은 "클듀"/);
  assert.match(sys, /\[승인 요청\]/);
  assert.match(sys, /\[넘기기\]/);
  assert.doesNotMatch(sys, /팀장|부장|과장|대리|사원/);
});

test('parseActions pulls approval and handoff lines out of an answer', () => {
  const r = parseActions('숙소를 찾았어요.\n[승인 요청] 해운대 숙소 1박 결제 18만 4천 원\n- [넘기기] Muse: 결제');
  assert.equal(r.clean, '숙소를 찾았어요.');
  assert.equal(r.approval, '해운대 숙소 1박 결제 18만 4천 원');
  assert.deepEqual(r.handoff, { to: 'Muse', task: '결제' });
  assert.deepEqual(parseActions('그냥 답이에요').approval, null);
  assert.deepEqual(parseActions('[넘기기] 없음: 메일 정리').handoff, { to: '없음', task: '메일 정리' });
});

test('two 진행 담당 take turns, one human request each', () => {
  const room = makeRoom({ participants: [{ name: 'A' }, { name: 'B' }, { name: 'C' }] });
  const [a, b] = room.participants;
  room.leadId = a.id;
  room.coLeadId = b.id;
  const ask = () => room.messages.push({ author: { type: 'human', id: 'human', name: 'You' }, content: 'q' });
  ask();
  assert.equal(pickLead(room).id, a.id);
  ask();
  assert.equal(pickLead(room).id, b.id);
  ask();
  assert.equal(pickLead(room).id, a.id);
});

test('handoff: the named AI takes the task; nobody → a no-owner card', async () => {
  const store = new Store(tmp());
  const seen = [];
  const runner = new RoomRunner(store, {
    chatFn: async (_p, req) => {
      const who = nameIn(req);
      seen.push([who, /넘겨받은 일: (.+)/.exec(req.system)?.[1] || '']);
      if (who === 'A') return '찾았어요.\n[넘기기] B: 결제하기';
      if (who === 'B') return '결제했어요.\n[넘기기] 없음: 우편 보내기';
      return 'ok';
    },
  });
  const room = store.saveRoom(makeRoom({ participants: [{ name: 'A' }, { name: 'B' }] }));
  const [a, b] = room.participants;
  await runner.agentTurn(room.id, a.id);
  assert.deepEqual(seen, [['A', ''], ['B', '결제하기']]);
  const msgs = store.getRoom(room.id).messages;
  assert.deepEqual(msgs.map((m) => m.kind || m.author.name), ['A', 'handoff', 'B', 'no-owner']);
  assert.equal(msgs[0].content, '찾았어요.');
  assert.equal(msgs[1].toId, b.id);
  assert.equal(msgs[3].task, '우편 보내기');

  const m = runner.resolveNoOwner(room.id, msgs[3].id, 'mine');
  assert.equal(m.noOwner.state, 'mine');
  assert.match(store.getRoom(room.id).messages.at(-1).content, /내가 직접/);

  // Turned off for the room: no handoff happens.
  const off = store.saveRoom(makeRoom({ participants: [{ name: 'A' }, { name: 'B' }], handoff: false }));
  seen.length = 0;
  await runner.agentTurn(off.id, off.participants[0].id);
  assert.deepEqual(seen.map((s) => s[0]), ['A']);
});

test('handoff chains stop after a few hops', async () => {
  const store = new Store(tmp());
  const runner = new RoomRunner(store, { chatFn: async (_p, req) => (nameIn(req) === 'A' ? '[넘기기] B: 핑' : '[넘기기] A: 퐁') });
  const room = store.saveRoom(makeRoom({ participants: [{ name: 'A' }, { name: 'B' }] }));
  await runner.agentTurn(room.id, room.participants[0].id);
  const msgs = store.getRoom(room.id).messages;
  assert.ok(msgs.length < 12);
  assert.match(msgs.at(-1).content, /멈췄어요/);
});

test('approval: the request waits for me; approving tells the room', async () => {
  const store = new Store(tmp());
  const runner = new RoomRunner(store, { chatFn: async () => '[승인 요청] 숙소 결제 18만 원\n[넘기기] B: 다음 일' });
  const room = store.saveRoom(makeRoom({ participants: [{ name: 'A' }, { name: 'B' }] }));
  const msg = await runner.agentTurn(room.id, room.participants[0].id);
  assert.deepEqual(msg.approval, { text: '숙소 결제 18만 원', state: 'pending' });
  // A pending approval holds the handoff back.
  assert.equal(store.getRoom(room.id).messages.length, 1);
  runner.decideApproval(room.id, msg.id, 'approve');
  const after = store.getRoom(room.id).messages;
  assert.equal(after[0].approval.state, 'approved');
  assert.match(after.at(-1).content, /^승인했어요: 숙소 결제/);
  assert.throws(() => runner.decideApproval(room.id, msg.id, 'reject'), /이미 답한/);
});

test('AI status: working, waiting, quiet, off', () => {
  const room = makeRoom({ participants: [{ name: 'A' }, { name: 'B' }, { name: 'C', provider: 'manual' }, { name: 'D', enabled: false }] });
  const [a, b, c] = room.participants;
  room.messages.push({ author: { type: 'agent', id: b.id, name: 'B' }, content: 'hi', createdAt: '2026-12-19T01:00:00Z' });
  const now = Date.parse('2026-12-19T03:00:00Z');
  const s = aiStatus(room, { typing: [a.id], waiting: [{ agentId: c.id, since: new Date(now - QUIET_MS - 1000).toISOString() }] }, {}, now);
  assert.deepEqual(s.map((x) => x.status), ['working', 'idle', 'quiet', 'off']);
  assert.equal(s[1].posts, 1);
  assert.equal(s[2].connect.kind, 'manual');
});

test('webhook: delivered right away; after 3 failures it falls back to checking every 5 minutes', async () => {
  const store = new Store(tmp());
  const agent = { name: '피클', llm: 'Pickle', provider: 'manual' };
  saveHook(store, 'pickle', { mode: 'webhook', url: 'https://hooks.example.test/pickle' });
  const sent = [];
  let up = true;
  const fetchImpl = async (url, init) => {
    sent.push([url, JSON.parse(init.body)]);
    return { ok: up, status: up ? 200 : 502 };
  };
  const r = await deliverTurn({ store, fetchImpl, agent, payload: { type: 'turn', prompt: 'p' } });
  assert.equal(r.ok, true);
  assert.equal(sent[0][0], 'https://hooks.example.test/pickle');
  up = false;
  let switched = null;
  for (let i = 0; i < MAX_FAILS; i++) await deliverTurn({ store, fetchImpl, agent, payload: {}, onSwitch: (x) => (switched = x) });
  assert.equal(switched.fallback, 'poll');
  const h = hookPrefs(store.getSettings(), 'pickle');
  assert.equal(h.mode, 'poll');
  assert.ok(h.switchedAt);
  assert.equal(h.url, 'https://hooks.example.test/pickle');
  assert.throws(() => saveHook(store, 'pickle', { mode: 'webhook', url: '' }), /웹훅 주소/);
  assert.throws(() => saveHook(store, 'pickle', { url: 'ftp://x' }), /http/);
});

test('HTTP: team settings, AI status, approval, hooks pending → reply', async () => {
  const hookCalls = [];
  const { server } = createApp({
    available: async () => [],
    dataDir: tmp(),
    home: tmp(),
    chatFn: async (_p, req) => (nameIn(req) === 'A' ? '[승인 요청] 결제 1만 원' : 'ok'),
    hookFetch: async (url, init) => {
      hookCalls.push([url, JSON.parse(init.body)]);
      return { ok: true, status: 200 };
    },
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const j = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  const until = async (fn) => {
    for (let i = 0; i < 100; i++) {
      const v = await fn();
      if (v) return v;
      await new Promise((ok) => setTimeout(ok, 20));
    }
    throw new Error('timed out');
  };
  try {
    const { body: room } = await j('POST', '/api/rooms', { title: 't', participants: [{ name: 'A' }, { name: '피클', llm: 'Pickle', provider: 'manual' }] });
    const [a, p] = room.participants;
    let r = await j('PATCH', `/api/rooms/${room.id}`, { coLeadId: p.id, askFor: ['money', 'bogus'], handoff: false });
    assert.equal(r.body.coLeadId, p.id);
    assert.deepEqual(r.body.askFor, ['money']);
    assert.equal(r.body.handoff, false);

    // Webhook for the copy & paste AI, then a turn for it.
    assert.equal((await j('PUT', '/api/hooks/pickle', { mode: 'webhook', url: 'https://hooks.example.test/p' })).status, 200);
    const test = await j('POST', '/api/hooks/pickle/test');
    assert.equal(test.body.ok, true);
    await j('POST', `/api/rooms/${room.id}/messages`, { content: '@피클 일정 봐 줘' });
    await until(() => hookCalls.some(([, b]) => b.type === 'turn'));
    const turn = hookCalls.find(([, b]) => b.type === 'turn')[1];
    assert.equal(turn.ai, '피클');

    const status = (await j('GET', `/api/rooms/${room.id}/ai-status`)).body;
    assert.equal(status.find((x) => x.id === p.id).status, 'waiting');
    assert.equal(status.find((x) => x.id === p.id).connect.kind, 'webhook');

    const pending = (await j('GET', '/api/hooks/pending?ai=pickle')).body.pending;
    assert.equal(pending.length, 1);
    assert.equal((await j('POST', '/api/hooks/reply', { requestId: pending[0].requestId, reply: '내일 3시 비어요' })).status, 200);
    assert.equal((await j('POST', '/api/hooks/reply', { requestId: pending[0].requestId, reply: 'again' })).status, 404);
    await until(async () => (await j('GET', `/api/rooms/${room.id}`)).body.messages.some((m) => m.content === '내일 3시 비어요'));

    // Approval card from A.
    await until(async () => !(await j('GET', `/api/rooms/${room.id}`)).body.status.running);
    await j('POST', `/api/rooms/${room.id}/messages`, { content: '@A 결제해 줘' });
    const asked = await until(async () => (await j('GET', `/api/rooms/${room.id}`)).body.messages.find((m) => m.approval));
    assert.equal(asked.approval.state, 'pending');
    assert.equal((await j('POST', `/api/rooms/${room.id}/approval`, { messageId: asked.id, decision: 'maybe' })).status, 400);
    const done = await j('POST', `/api/rooms/${room.id}/approval`, { messageId: asked.id, decision: 'reject' });
    assert.equal(done.body.approval.state, 'rejected');
    assert.equal((await j('GET', '/api/hooks')).body[0].mode, 'webhook');
  } finally {
    server.close();
  }
});
