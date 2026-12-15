import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AppStore, MemoryKV, MemorySecrets } from '../src/core/store.ts';
import { RoomRunner, makeRoom, buildAgentMessages } from '../src/core/rooms.ts';
import { chat } from '../src/core/providers.ts';

async function setup(participants: any[], mode = 'lead', replies: (p: string, sys: string) => string = (p) => `${p} 답`) {
  const store = new AppStore(new MemoryKV(), new MemorySecrets());
  await store.saveSettings({ GEMINI_API_KEY: 'k1', GROQ_API_KEY: 'k2' });
  const calls: { provider: string; system: string }[] = [];
  const fake = (async (provider: string, req: any) => {
    calls.push({ provider, system: req.system });
    return replies(provider, req.system);
  }) as typeof chat;
  const room = makeRoom({ title: 't', participants, mode });
  await store.saveRoom(room);
  return { store, runner: new RoomRunner(store, fake), room, calls };
}

test('mac-only AIs are skipped with one line; phone AIs answer', async () => {
  const { store, runner, room, calls } = await setup([{ name: 'Claude', provider: 'claude-cli' }, { name: 'Gemini', provider: 'gemini' }]);
  await runner.send(room.id, '안녕');
  const msgs = store.getRoom(room.id)!.messages;
  assert.equal(msgs[0].author.type, 'human');
  assert.match(msgs[1].content, /Claude.*맥에서만/);
  assert.equal(msgs[2].author.name, 'Gemini');
  assert.deepEqual(calls.map((c) => c.provider), ['gemini']);
});

test('lead mode: plan, assigned answers, final synthesis', async () => {
  const { store, runner, room } = await setup(
    [{ name: 'Gemini', provider: 'gemini' }, { name: 'Groq', provider: 'groq' }],
    'lead',
    (p, sys) => (sys.includes('JSON 한 개로만') ? '{"plan":"나눠요","assign":[{"name":"Gemini","task":"일정"},{"name":"Groq","task":"맛집"}]}' : sys.includes('종합') ? '종합: 끝' : `${p} 답`),
  );
  await runner.send(room.id, '부산 여행 짜 줘');
  const msgs = store.getRoom(room.id)!.messages;
  assert.deepEqual(msgs.map((m) => m.kind || m.author.name), ['You', 'plan', 'Gemini', 'Groq', 'synthesis']);
  assert.equal(msgs.at(-1)!.content, '종합: 끝');
});

test('@mention asks only that AI; errors become readable messages', async () => {
  const { store, runner, room } = await setup([{ name: 'Gemini', provider: 'gemini' }, { name: 'Groq', provider: 'groq' }], 'lead', (p) => {
    if (p === 'groq') throw Object.assign(new Error('무료 한도를 다 썼어요'), { kind: 'quota' });
    return 'ok';
  });
  await runner.send(room.id, '@Groq 맛집');
  const last = store.getRoom(room.id)!.messages.at(-1)!;
  assert.equal(last.author.name, 'Groq');
  assert.equal(last.error, true);
  assert.equal(last.errorKind, 'quota');
});

test('no phone AI: tells the user what to do', async () => {
  const { store, runner, room } = await setup([{ name: 'Codex', provider: 'codex-cli' }]);
  await runner.send(room.id, 'hi');
  assert.match(store.getRoom(room.id)!.messages.at(-1)!.content, /AI 연결/);
});

test('transcript: own messages are assistant, others tagged; pictures attached', async () => {
  const { store, room } = await setup([{ name: 'Gemini', provider: 'gemini' }]);
  const p = room.participants[0];
  await store.writeImage('img1', { mime: 'image/png', data: 'AAAA' });
  room.messages.push(
    { id: 'm1', createdAt: '1', author: { type: 'human', id: 'human', name: 'You' }, content: '이거 봐', images: [{ id: 'img1', mime: 'image/png' }] },
    { id: 'm2', createdAt: '2', author: { type: 'agent', id: p.id, name: 'Gemini' }, content: '봤어요' },
  );
  const out = await buildAgentMessages(room, p, (id) => store.readImage(id));
  assert.equal(out[0].role, 'user');
  assert.equal(out[0].images?.[0].data, 'AAAA');
  assert.equal(out[1].role, 'assistant');
  assert.equal(out.at(-1)!.role, 'user');
});

test('missing key and mac-only provider give clear errors', async () => {
  await assert.rejects(chat('groq', { model: '', messages: [] }, {}), /키가 없어요/);
  await assert.rejects(chat('codex-cli', { model: '', messages: [] }, {}), /맥에서만/);
});
