import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AppStore, MemoryKV, MemorySecrets } from '../src/core/store.ts';
import { RoomRunner, makeRoom, buildAgentMessages, systemPromptFor, draftRules, DEFAULT_LEAD_RULES, displayLabel, parseActions, parseReview, pickLead, reviewAskOf, reviewOf, roleOf, withRole } from '../src/core/rooms.ts';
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

test('room rules reach every AI, lead rules only the lead; AI draft is cleaned', async () => {
  const room = makeRoom({ title: '여행', participants: [{ name: 'A', provider: 'gemini' }, { name: 'B', provider: 'groq' }] });
  assert.equal(room.rules, '');
  assert.equal(room.leadRules, DEFAULT_LEAD_RULES);
  room.rules = '결론부터 세 줄\n숫자는 출처와 함께';
  const [a, b] = room.participants;
  assert.match(systemPromptFor(room, a), /- 결론부터 세 줄\n- 숫자는 출처와 함께/);
  assert.match(systemPromptFor(room, a), /진행 지침/);
  assert.match(systemPromptFor(room, b), /- 결론부터 세 줄/);
  assert.doesNotMatch(systemPromptFor(room, b), /진행 지침/);
  const draft = await draftRules(room, async () => '1. 결론부터 쓰기\n- 숫자는 출처와 함께\n\n');
  assert.equal(draft, '결론부터 쓰기\n숫자는 출처와 함께');
});

test('participant nickname, LLM name, 진행 방식 and bell (same as the Mac)', () => {
  const room = makeRoom({ participants: [{ name: '클듀', llm: 'Claude', autonomy: 'ask', muted: true, provider: 'anthropic' }, { name: 'Gemini' }] });
  const [a, b] = room.participants;
  assert.equal(a.llm, 'Claude');
  assert.equal(a.autonomy, 'ask');
  assert.equal(a.muted, true);
  assert.equal(b.llm, 'Gemini');
  assert.equal(b.autonomy, 'auto');
  assert.equal(displayLabel(a), '클듀 · Claude');
  assert.equal(displayLabel(b), 'Gemini');
});

test('parseActions pulls approval and handoff lines out of an answer', () => {
  const a = parseActions('숙소는 찾았어요.\n[승인 요청] 해운대 1박 결제 18만 4천 원');
  assert.equal(a.clean, '숙소는 찾았어요.');
  assert.equal(a.approval, '해운대 1박 결제 18만 4천 원');
  const h = parseActions('결제는 못 해요.\n- [넘기기] @Groq: 숙소 결제');
  assert.deepEqual(h.handoff, { to: 'Groq', task: '숙소 결제' });
  assert.equal(h.clean, '결제는 못 해요.');
});

test('handoff: the named AI answers next, with a line saying so', async () => {
  const { store, runner, room } = await setup([{ name: 'Gemini', provider: 'gemini', strengths: '검색' }, { name: 'Groq', provider: 'groq', strengths: '결제' }], 'lead', (p, sys) =>
    p === 'gemini' && !sys.includes('넘겨받은') ? '후보는 찾았어요.\n[넘기기] Groq: 숙소 결제' : `${p} 끝`,
  );
  await runner.send(room.id, '@Gemini 숙소 잡아 줘');
  const msgs = store.getRoom(room.id)!.messages;
  assert.deepEqual(msgs.map((m) => m.kind || m.author.name), ['You', 'Gemini', 'handoff', 'Groq']);
  assert.equal(msgs[1].content, '후보는 찾았어요.');
  assert.match(msgs[2].content, /Gemini가 "숙소 결제"를 Groq에게 넘겼어요/);
});

test('handoff to nobody leaves a no-owner card; handoffs stop after 3', async () => {
  let n = 0;
  const { store, runner, room } = await setup([{ name: 'Gemini', provider: 'gemini' }, { name: 'Groq', provider: 'groq' }], 'lead', () => (++n === 1 ? '[넘기기] 없음: 메일 정리' : '?'));
  await runner.send(room.id, '@Gemini 메일 정리해 줘');
  const card = store.getRoom(room.id)!.messages.at(-1)!;
  assert.equal(card.kind, 'no-owner');
  await runner.resolveNoOwner(room.id, card.id, 'mine');
  assert.equal((store.getRoom(room.id)!.messages.find((m) => m.id === card.id)!.noOwner as any).state, 'mine');
  assert.match(store.getRoom(room.id)!.messages.at(-1)!.content, /내가 직접 하기로/);

  const ping = await setup([{ name: 'Gemini', provider: 'gemini' }, { name: 'Groq', provider: 'groq' }], 'lead', (p) => `[넘기기] ${p === 'gemini' ? 'Groq' : 'Gemini'}: 식당 예약`);
  await ping.runner.send(ping.room.id, '@Gemini 식당 예약');
  const last = ping.store.getRoom(ping.room.id)!.messages;
  assert.equal(last.filter((m) => m.kind === 'handoff').length, 3);
  assert.match(last.at(-1)!.content, /3번 이어져서 여기서 멈췄어요/);
});

test('approval card: approve sends the reply back to that AI', async () => {
  let n = 0;
  const { store, runner, room } = await setup([{ name: 'Gemini', provider: 'gemini' }], 'lead', () => (++n === 1 ? '결제 전에 여쭤요.\n[승인 요청] 1박 18만 원 결제' : '결제했어요'));
  await runner.send(room.id, '숙소 잡아 줘');
  const card = store.getRoom(room.id)!.messages.at(-1)!;
  assert.deepEqual(card.approval, { text: '1박 18만 원 결제', state: 'pending' });
  await runner.decideApproval(room.id, card.id, 'approve');
  const msgs = store.getRoom(room.id)!.messages;
  assert.equal((msgs.find((m) => m.id === card.id)!.approval as any).state, 'approved');
  assert.match(msgs.at(-2)!.content, /승인했어요: 1박 18만 원 결제/);
  assert.equal(msgs.at(-1)!.content, '결제했어요');
  await assert.rejects(runner.decideApproval(room.id, card.id, 'reject'), /이미 답한/);
});

test('co-leads take turns; 진행 방식 and 나에게 물어볼 일 reach the prompt', () => {
  const room = makeRoom({ participants: [{ name: 'Gemini', provider: 'gemini' }, { name: 'Groq', provider: 'groq', autonomy: 'ask' }] });
  const [a, b] = room.participants;
  Object.assign(room, withRole(room, b.id, 'colead'));
  assert.equal(room.leadId, a.id);
  assert.equal(room.coLeadId, b.id);
  assert.equal(roleOf(room, b), 'colead');
  assert.equal(pickLead(room)!.id, b.id); // 0 requests so far → co-lead first
  room.messages.push({ id: 'm1', createdAt: '', author: { type: 'human', id: 'human', name: 'You' }, content: 'x' });
  assert.equal(pickLead(room)!.id, a.id);
  assert.match(systemPromptFor(room, b), /물어보고 진행/);
  assert.match(systemPromptFor(room, a), /혼자 진행/);
  assert.match(systemPromptFor(room, a), /돈이 드는 일/);
  room.askFor = ['files'];
  assert.doesNotMatch(systemPromptFor(room, a), /돈이 드는 일/);
  Object.assign(room, withRole(room, b.id, 'reviewer'));
  assert.equal(room.coLeadId, null);
  assert.equal(room.participants[1].role, 'reviewer');
});

test('another AI reviews an answer, and its writer revises it when asked', async () => {
  const { store, runner, room, calls } = await setup([{ name: 'Gemini', provider: 'gemini' }, { name: 'Groq', provider: 'groq' }], 'compare', (p) => `${p} 답`);
  await runner.send(room.id, '얼마야?');
  const msgs = () => store.getRoom(room.id)!.messages;
  const target = msgs().find((m) => m.author.name === 'Gemini')!;
  assert.deepEqual(runner.reviewersFor(room, target).map((p) => p.name), ['Groq']);
  const seen: string[] = [];
  let fail = false;
  (runner as any).chatImpl = async (provider: string, req: any) => {
    seen.push(JSON.stringify(req));
    if (fail) throw new Error('429 quota');
    return provider === 'groq' ? '고칠 점 2개\n1. 토요일 요금\n2. 세금 [넘기기] Gemini: 다시' : '고친 답';
  };
  calls.length = 0;
  await runner.requestReview(room.id, target.id, [room.participants[1].id], '요금');
  const ask = msgs().find((m) => m.kind === 'review-ask')!;
  const review = msgs().at(-1)!;
  assert.equal(reviewAskOf(ask)?.state, 'done');
  assert.deepEqual([review.kind, review.reviewOf, reviewOf(review)?.points, reviewOf(review)?.state], ['review', target.id, 2, 'open']);
  assert.match(review.content, /^1\. 토요일 요금/);
  assert.match(seen[0], /특히 봐 달라고 한 부분: 요금/);

  await runner.settleReview(room.id, review.id, 'fix');
  const revised = msgs().at(-1)!;
  assert.deepEqual([revised.kind, revised.author.name, revised.content, revised.revisedFrom], ['revised', 'Gemini', '고친 답', ['Groq']]);
  assert.equal(reviewOf(msgs().find((m) => m.id === review.id)!)?.state, 'fixed');
  await assert.rejects(runner.settleReview(room.id, review.id, 'keep'), /이미 정한/);

  fail = true;
  await runner.requestReview(room.id, target.id, [room.participants[1].id]);
  assert.equal(msgs().at(-1)!.kind, 'review-ask', 'a failure is on the ask line, not a message of its own');
  assert.deepEqual([reviewAskOf(msgs().at(-1)!)?.state, reviewAskOf(msgs().at(-1)!)?.failed?.[0].why], ['failed', '쓸 수 있는 횟수를 다 써서']);
});

test('a review cut off by closing the app does not stay "going on"', () => {
  const at = new Date(Date.now() - 11 * 60000).toISOString();
  const base = { id: 'm', content: '', author: { type: 'system', id: 'x', name: 'x' }, createdAt: at } as any;
  assert.equal(reviewAskOf({ ...base, reviewAsk: { targetId: 't', reviewers: [], state: 'running' } })?.state, 'stopped');
  assert.equal(reviewOf({ ...base, review: { state: 'fixing', points: 1, at } })?.state, 'open');
  assert.equal(reviewOf({ ...base, review: { state: 'fixing', points: 1, at: new Date().toISOString() } })?.state, 'fixing');
  assert.deepEqual(parseReview('고칠 점 없음\n날짜를 확인했어요'), { points: 0, content: '날짜를 확인했어요' });
});
