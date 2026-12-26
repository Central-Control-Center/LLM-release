// Figma v0.3.0 24–25: 긴 방 요약해서 새 방으로 이어가기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeRoom, systemPromptFor, visibleMessages, MAX_CONTEXT_MESSAGES } from '../src/rooms.js';
import { contextInfo, chunkTranscript, cleanSummary, continueRoom, draftSummary, nextTitle } from '../src/continueRoom.js';
import { createApp } from '../server.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'llmcc-continue-'));
const fill = (room, n, len = 20) => {
  for (let i = 0; i < n; i++) room.messages.push({ id: 'm' + i, author: i % 2 ? { type: 'agent', id: room.participants[0]?.id, name: 'A' } : { type: 'human', id: 'human', name: 'You' }, content: `글 ${i} ` + 'x'.repeat(len) });
};
const SUMMARY = '목표: 화면 3개\n정한 것: 예산 월 30만 원\n끝난 일: 화면 1\n남은 일: 화면 2\n열린 질문: 없음';

test('contextInfo offers to continue only once AIs lose the start of the room', () => {
  const room = makeRoom({ participants: [{ name: 'A' }] });
  fill(room, MAX_CONTEXT_MESSAGES);
  assert.deepEqual(contextInfo(room), { total: MAX_CONTEXT_MESSAGES, hidden: 0, limit: MAX_CONTEXT_MESSAGES, suggest: false });
  fill(room, 5);
  assert.equal(contextInfo(room).hidden, 5);
  assert.equal(contextInfo(room).suggest, true);
  room.continueDismissed = true;
  assert.equal(contextInfo(room).suggest, false);
});

test('long rooms are read in bounded pieces, then summarised from the notes', async () => {
  const room = makeRoom({ title: '긴 방', participants: [{ name: 'A', provider: 'mock' }, { name: '붙여넣기', provider: 'manual' }] });
  fill(room, 400, 400);
  const chunks = chunkTranscript(room);
  assert.ok(chunks.length > 1 && chunks.length <= 8);
  const calls = [];
  const progress = [];
  const out = await draftSummary(room, async (_p, req) => (calls.push(req), calls.length <= chunks.length ? 'memo' : `- ${SUMMARY.split('\n').join('\n- ')}`), {
    onProgress: (p) => progress.push(p),
  });
  assert.equal(calls.length, chunks.length + 1);
  assert.match(calls.at(-1).system, /목표/);
  assert.equal(out.summary, SUMMARY); // list markers stripped
  assert.equal(out.by.name, 'A');
  assert.deepEqual(progress.at(-1), { step: chunks.length + 1, of: chunks.length + 1 });
  await assert.rejects(draftSummary(room, async () => 'x', { by: room.participants[1].id }), /요약을 쓸 수 없어요/);
});

test('continueRoom carries what was picked, never room keys, and archives the old room', () => {
  const room = makeRoom({ title: '신규 기능', rules: '결론부터', participants: [{ name: '클듀', provider: 'mock' }, { name: 'Codex', provider: 'mock' }] });
  room.leadId = room.participants[0].id;
  room.skills = { sk_ab: true };
  room.tasks = [{ id: 't1', state: 'done' }, { id: 't2', state: 'todo' }];
  room.roomKeys = [{ id: 'k1', hash: 'secret' }];
  fill(room, 30);
  const { room: old, next } = continueRoom(room, { summary: SUMMARY, carry: { recent: true, skills: false }, by: { name: '클듀' } });
  assert.equal(next.title, '신규 기능 · 2');
  assert.equal(next.rules, '결론부터');
  assert.equal(next.leadId, room.participants[0].id);
  assert.deepEqual(next.participants.map((p) => p.name), ['클듀', 'Codex']);
  assert.equal(next.skills, undefined);
  assert.deepEqual(next.tasks.map((t) => t.id), ['t2']);
  assert.equal(next.roomKeys, undefined);
  assert.equal(next.messages[0].kind, 'summary');
  assert.equal(next.messages.length, 1 + 20);
  assert.deepEqual(next.continuedFrom, { id: room.id, title: '신규 기능' });
  assert.equal(old.archived, true);
  assert.deepEqual(old.continuedTo, { id: next.id, title: next.title });
  assert.equal(old.messages.at(-1).kind, 'continued');
  assert.throws(() => continueRoom(old, { summary: SUMMARY }), /이미 보관/);
  assert.equal(nextTitle('신규 기능 · 2'), '신규 기능 · 3');
  assert.equal(cleanSummary('  '), '');
});

test('the new room hands the summary to every AI once, in the system prompt', () => {
  const room = makeRoom({ title: '원래', participants: [{ name: 'A', provider: 'mock' }] });
  fill(room, 3);
  const { next } = continueRoom(room, { summary: SUMMARY, carry: { team: true } });
  const sys = systemPromptFor(next, next.participants[0]);
  assert.match(sys, /이전 방 요약 \(이 방은 앞 방 "원래"에서 이어졌어요/);
  assert.match(sys, /예산 월 30만 원/);
  assert.equal(visibleMessages(next, next.participants[0]).length, 0);
});

test('API: draft, continue, archived room refuses new messages, unarchive', async () => {
  const { server } = createApp({ available: async () => [], dataDir: tmp(), home: tmp(), chatFn: async () => SUMMARY });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const j = async (method, url, body) => {
    const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json() };
  };
  try {
    const room = (await j('POST', '/api/rooms', { title: '긴 방', autoParticipants: false, participants: [{ name: 'A', provider: 'mock' }] })).body;
    const draft = await j('POST', `/api/rooms/${room.id}/continue/draft`, {});
    assert.equal(draft.status, 400); // nothing to summarise yet
    await j('POST', `/api/rooms/${room.id}/messages`, { content: '예산은 월 30만 원', respond: 'none' });
    const d2 = await j('POST', `/api/rooms/${room.id}/continue/draft`, {});
    assert.equal(d2.status, 200);
    assert.equal(d2.body.summary, SUMMARY);
    const got = await j('GET', `/api/rooms/${room.id}`);
    assert.equal(got.body.context.total, 1);
    const made = await j('POST', `/api/rooms/${room.id}/continue`, { summary: d2.body.summary, title: '이어서' });
    assert.equal(made.status, 201);
    assert.equal(made.body.title, '이어서');
    assert.equal(made.body.messages[0].kind, 'summary');
    const blocked = await j('POST', `/api/rooms/${room.id}/messages`, { content: 'hi', respond: 'none' });
    assert.equal(blocked.status, 409);
    const list = (await j('GET', '/api/rooms')).body;
    assert.equal(list.find((r) => r.id === room.id).archived, true);
    await j('PATCH', `/api/rooms/${room.id}`, { archived: false });
    assert.equal((await j('POST', `/api/rooms/${room.id}/messages`, { content: 'hi', respond: 'none' })).status, 201);
    await j('PATCH', `/api/rooms/${room.id}`, { continueDismissed: true });
    assert.equal((await j('GET', `/api/rooms/${room.id}`)).body.continueDismissed, true);
  } finally {
    server.close();
  }
});
