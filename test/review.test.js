// 다른 AI에게 검토 요청 (Figma v0.3.0 38)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';
import { RoomRunner, makeRoom, parseReview, whyNot, buildAgentMessages } from '../src/rooms.js';
import { createApp } from '../server.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'llmcc-'));
const limits = { retries: 0 };
function setup(chatFn) {
  const store = new Store(tmp());
  const room = makeRoom({ title: '여행', participants: [{ name: 'Claude', provider: 'claude-cli' }, { name: 'Gemini', provider: 'gemini' }, { name: 'GPT', provider: 'openai' }] });
  const [c, g, o] = room.participants;
  room.messages = [
    { id: 'm_1', author: { type: 'human', id: 'human', name: 'You' }, content: '예산 짜 줘', createdAt: 'x' },
    { id: 'm_2', author: { type: 'agent', id: c.id, name: 'Claude' }, content: '합계 30만 원', createdAt: 'x' },
  ];
  store.saveRoom(room);
  const runner = new RoomRunner(store, { chatFn, limits });
  return { store, runner, id: room.id, c, g, o, msgs: () => store.getRoom(room.id).messages };
}

test('the first line of a review is its count', () => {
  assert.deepEqual(parseReview('고칠 점 2개\n1. 합계\n2. 날짜'), { points: 2, content: '1. 합계\n2. 날짜' });
  assert.deepEqual(parseReview('**고칠 점: 1개**\n1. 합계'), { points: 1, content: '1. 합계' });
  assert.deepEqual(parseReview('고칠 점 없음\n합계가 맞아요.'), { points: 0, content: '합계가 맞아요.' });
  assert.equal(parseReview('고칠 점 없음').content, '고칠 점을 찾지 못했어요.');
  assert.deepEqual(parseReview('합계가 틀려요'), { points: null, content: '합계가 틀려요' });
  assert.match(whyNot('HTTP 429 RESOURCE_EXHAUSTED'), /횟수를 다 써서/);
});

test('two AIs review one answer, then its author fixes it', async () => {
  const seen = [];
  const { runner, id, c, g, o, msgs } = setup(async (provider, req) => {
    seen.push({ provider, system: req.system });
    if (provider === 'gemini') return '고칠 점 1개\n1. 합계는 32만 원이에요\n[넘기기] Claude: 고쳐 줘';
    if (provider === 'openai') return '고칠 점 없음\n날짜는 맞아요.';
    return '합계 32만 원';
  });
  const { ask, run } = runner.requestReview(id, { messageId: 'm_2', reviewers: [g.id, o.id, c.id], focus: '합계' });
  assert.equal(ask.reviewAsk.state, 'running');
  assert.deepEqual(ask.reviewAsk.reviewers.map((r) => r.name), ['Gemini', 'GPT']); // never its own author
  assert.throws(() => runner.requestReview(id, { messageId: 'm_2', reviewers: [g.id] }), /진행 중/);
  await run;
  assert.equal(seen.length, 2, 'a review is one call each, no handoff');
  assert.ok(seen.every((s) => s.system.includes('합계 30만 원') && s.system.includes('특히 봐 달라고 한 부분: 합계')));
  const [r1, r2] = msgs().filter((m) => m.kind === 'review').sort((a, b) => b.review.points - a.review.points);
  assert.deepEqual([r1.review, r2.review, r1.reviewOf], [{ state: 'open', points: 1 }, { state: 'fine', points: 0 }, 'm_2']);
  assert.equal(msgs().find((m) => m.kind === 'review-ask').reviewAsk.state, 'done');
  assert.ok(!JSON.stringify(buildAgentMessages({ messages: msgs(), participants: [] }, c)).includes('맡겼어요'));

  await runner.settleReview(id, r1.id, 'fix').run;
  const fixed = msgs().at(-1);
  assert.deepEqual([fixed.kind, fixed.revises, fixed.revisedFrom, fixed.author.id], ['revised', 'm_2', ['Gemini'], c.id]);
  assert.equal(msgs().find((m) => m.id === r1.id).review.state, 'fixed');
  assert.throws(() => runner.settleReview(id, r1.id, 'keep'), /이미/);
});

test('a reviewer that fails says why, and a failed fix can be tried again', async () => {
  let limit = true;
  const { runner, id, g, o, msgs } = setup(async (provider) => {
    if (provider === 'gemini' && limit) throw new Error('429 quota exceeded');
    if (provider === 'claude-cli') throw new Error('boom');
    return '고칠 점 1개\n1. 합계';
  });
  await runner.requestReview(id, { messageId: 'm_2', reviewers: [g.id, o.id] }).run;
  const ask = msgs().find((m) => m.kind === 'review-ask').reviewAsk;
  assert.deepEqual([ask.state, ask.failed.map((f) => [f.name, f.why])], ['failed', [['Gemini', '쓸 수 있는 횟수를 다 써서']]]);
  const review = msgs().find((m) => m.kind === 'review');
  await runner.settleReview(id, review.id, 'fix').run;
  assert.equal(msgs().find((m) => m.id === review.id).review.state, 'open');
  await runner.settleReview(id, review.id, 'keep').run;
  assert.equal(msgs().find((m) => m.id === review.id).review.state, 'kept');
  limit = false;
});

test('stop and restart leave a review that can simply be asked for again', async () => {
  const { store, runner, id, g, msgs } = setup(() => new Promise(() => {}));
  const { run } = runner.requestReview(id, { messageId: 'm_2', reviewers: [g.id] });
  runner.stop(id);
  await run;
  assert.equal(msgs().filter((m) => m.reviewAsk).at(-1).reviewAsk.state, 'stopped');
  runner.requestReview(id, { messageId: 'm_2', reviewers: [g.id] });
  new RoomRunner(store, { limits }).recover(); // the app was closed in the middle
  assert.equal(msgs().filter((m) => m.reviewAsk).at(-1).reviewAsk.state, 'stopped');
  assert.equal(store.getRoom(id).interrupted, undefined);
  runner.stop(id);
});

test('API: ask for a review, keep the answer', async () => {
  const app = createApp({ dataDir: tmp(), home: tmp(), livePoll: false, outsideLive: false, syncLive: false, chatFn: async () => '고칠 점 1개\n1. 합계', hubAis: async () => [] });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const post = async (p, body) => {
    const r = await fetch(`http://127.0.0.1:${app.server.address().port}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const room = makeRoom({ participants: [{ name: 'A', provider: 'mock' }, { name: 'B', provider: 'mock' }] });
  room.messages = [{ id: 'm_2', author: { type: 'agent', id: room.participants[0].id, name: 'A' }, content: '답' }];
  app.store.saveRoom(room);
  assert.equal((await post(`/api/rooms/${room.id}/review`, { messageId: 'm_2', reviewers: [] })).status, 400);
  assert.equal((await post(`/api/rooms/${room.id}/review`, { messageId: 'm_9', reviewers: ['x'] })).status, 404);
  assert.equal((await post(`/api/rooms/${room.id}/review`, { messageId: 'm_2', reviewers: [room.participants[1].id] })).status, 202);
  while (app.runner.running.size) await new Promise((r) => setTimeout(r, 10));
  const review = app.store.getRoom(room.id).messages.at(-1);
  assert.equal((await post(`/api/rooms/${room.id}/review/${review.id}`, { choice: 'keep' })).status, 202);
  assert.equal(app.store.getRoom(room.id).messages.at(-1).review.state, 'kept');
  app.server.close();
});
