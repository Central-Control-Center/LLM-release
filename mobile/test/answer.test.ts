// Who answers from the phone: the computer's subscription first, then the API, else wait.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AppStore, MemoryKV, MemorySecrets } from '../src/core/store.ts';
import { RoomRunner, makeRoom } from '../src/core/rooms.ts';
import { Answerer, apiModel, viaLine, viaMeta , pcName } from '../src/core/answer.ts';

const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
// A hub with one computer; `reply` plays the computer's part.
function fakeHub(reply: (m: any, say: (x: object) => void) => void = () => {}) {
  const fns = new Set<any>();
  const hub: any = {
    state: 'connected',
    sent: [] as any[],
    mac: { id: 'mac', name: '맥북', role: 'computer', online: true, me: false, status: { answer: true, ais: [{ id: 'claude-cli', name: 'Claude', state: 'ready' }] } },
    devicesNow: () => (hub.mac ? [hub.mac] : []),
    linkState: () => hub.state,
    info: () => ({ deviceId: 'phone' }),
    emit: (...a: any[]) => [...fns].forEach((f) => f(...a)),
    onLive: (f: any) => (fns.add(f), () => fns.delete(f)),
    sendTo(_d: string, m: any) {
      hub.sent.push(m);
      queueMicrotask(() => reply(m, (x) => hub.emit('message', 'mac', { id: m.id, ...x })));
      return true;
    },
  };
  return hub;
}
async function setup(hub: any, participants: any[], keys: any = {}, mode = 'compare') {
  const store = new AppStore(new MemoryKV(), new MemorySecrets());
  await store.saveSettings(keys);
  const api: any[] = [];
  const answerer = new Answerer(hub, { tickMs: 2, call: (async (p: string, r: any) => (api.push({ p, model: r.model }), `${p} 답`)) as any });
  const runner = new RoomRunner(store, undefined, null, answerer);
  const room = makeRoom({ title: 't', participants, mode });
  await store.saveRoom(room);
  return { store, runner, room, api, answerer, msgs: () => store.getRoom(room.id)!.messages };
}
const claude = { name: 'Claude', provider: 'claude-cli', model: 'sonnet' };
const KEY = { ANTHROPIC_API_KEY: 'k' };

test('subscription first: the answer arrives piece by piece and the API is not called', async () => {
  const hub = fakeHub((m, say) => {
    if (m.t !== 'ask') return;
    say({ t: 'ack' });
    say({ t: 'delta', at: 0, text: '부산' });
    say({ t: 'delta', at: 2, text: ' 가요' });
    say({ t: 'done', text: '부산 가요.' });
  });
  const { runner, room, api, msgs } = await setup(hub, [claude], KEY);
  const parts: string[] = [];
  runner.on((_, e) => e.type === 'partial' && parts.push(e.text));
  await runner.send(room.id, '안녕');
  assert.deepEqual(parts, ['부산', '부산 가요']);
  assert.equal(msgs().at(-1)!.content, '부산 가요.');
  assert.equal(viaMeta(msgs().at(-1)!.via as any), '맥북 · 구독');
  assert.equal(msgs().length, 2);
  assert.equal(api.length, 0);
  assert.equal(hub.sent[0].model, 'sonnet');
});

test('computer off: the API answers at once, said once; back on: said once, subscription again', async () => {
  const hub = fakeHub((m, say) => m.t === 'ask' && say({ t: 'done', text: '구독 답' }));
  hub.mac.online = false;
  const { runner, room, api, msgs } = await setup(hub, [claude], KEY);
  await runner.send(room.id, '하나');
  await runner.send(room.id, '둘');
  assert.deepEqual(msgs().map((m) => m.content), ['하나', '맥북이 꺼져서 Claude가 API로 답해요', 'anthropic 답', '둘', 'anthropic 답']);
  assert.equal(api[0].model, 'claude-sonnet-5-6');
  assert.equal(viaMeta(msgs()[2].via as any), 'API · Sonnet');
  hub.mac.online = true;
  await runner.send(room.id, '셋');
  assert.deepEqual(msgs().slice(-2).map((m) => m.content), ['맥북이 켜졌어요. 이제 구독으로 답해요', '구독 답']);
});

test('used-up plan, ended login, silence and a drop in the middle all go to the API', async () => {
  for (const [reply, line] of [
    [(m: any, say: any) => say({ t: 'error', code: 'limit', resets: '18:00' }), /한도를 다 써서 API로 답해요 · 18:00에 돌아와요/],
    [(m: any, say: any) => say({ t: 'error', code: 'login' }), /로그인이 끝나서 API로/],
    [() => {}, /맥북이 꺼져서/],
    [(m: any, say: any) => say({ t: 'delta', at: 0, text: '반만' }), /답하던 중에 맥북이 끊겨서 API로 처음부터/],
  ] as [any, RegExp][]) {
    const hub = fakeHub((m, say) => m.t === 'ask' && reply(m, say));
    const { runner, room, api, msgs } = await setup(hub, [claude], KEY);
    await runner.send(room.id, '안녕');
    assert.match(msgs()[1].content, line);
    assert.equal(msgs().at(-1)!.content, 'anthropic 답');
    assert.equal(api.length, 1);
  }
});

test('a phone app in the background does not fall back to the paid API', async () => {
  const hub = fakeHub();
  const { runner, room, api, msgs } = await setup(hub, [claude], KEY);
  const done = runner.send(room.id, '안녕');
  await tick(5);
  hub.state = 'off';
  await tick(120);
  assert.equal(api.length, 0);
  hub.state = 'connected';
  hub.emit('state', 'connected'); // asks again with the same id
  assert.equal(hub.sent.at(-1).id, hub.sent[0].id);
  hub.emit('message', 'mac', { id: hub.sent[0].id, t: 'done', text: '끝' });
  await done;
  assert.equal(msgs().at(-1)!.content, '끝');
});

test('no key: waits, can be handed over, and is answered when the computer comes on', async () => {
  const hub = fakeHub((m, say) => m.t === 'ask' && say({ t: 'done', text: '이제 답해요' }));
  hub.mac.online = false;
  const a = await setup(hub, [claude]);
  await a.runner.send(a.room.id, '안녕');
  let w = a.msgs().at(-1)!;
  assert.equal(w.kind, 'waiting');
  assert.equal(w.author.name, 'Claude가 맥북을 기다려요');
  assert.equal(w.content, '맥북이 켜지면 이어서 답해요.');
  await a.runner.resumeWaiting();
  assert.equal(a.msgs().length, 2);
  hub.mac.online = true;
  await a.runner.resumeWaiting();
  await tick();
  assert.equal(a.msgs().at(-1)!.content, '이제 답해요');
  await a.runner.resumeWaiting();
  await tick();
  assert.equal(a.msgs().length, 3);

  hub.mac.online = false;
  const b = await setup(hub, [claude], { GEMINI_API_KEY: 'g' });
  await b.runner.send(b.room.id, '안녕');
  w = b.msgs().at(-1)!;
  await b.runner.handOver(b.room.id, w.id, { name: 'Gemini', provider: 'gemini' });
  assert.equal(b.msgs().at(-1)!.content, 'gemini 답');
  assert.equal(b.msgs()[1].content, 'Gemini에게 맡겼어요.');
});

test('every question that waited in a room is answered, not only the last one', async () => {
  const hub = fakeHub((m, say) => m.t === 'ask' && say({ t: 'done', text: '둘 다 답해요' }));
  const { runner, room, msgs } = await setup(hub, [claude]);
  const ai = hub.mac.status.ais[0];
  ai.state = 'limit';
  await runner.send(room.id, '맛집도 알려 줘');
  ai.state = 'login';
  await runner.send(room.id, '숙소는?');
  assert.equal(msgs().filter((m) => m.kind === 'waiting').length, 2);
  // The first try fails too: the one new card still remembers both questions.
  ai.state = 'ready';
  hub.sent.length = 0;
  const reply = hub.sendTo;
  hub.sendTo = (_: string, m: any) => (hub.sent.push(m), queueMicrotask(() => ((ai.state = 'limit'), hub.emit('message', 'mac', { id: m.id, t: 'error', code: 'limit' }))), true);
  await runner.resumeWaiting();
  await tick(20);
  assert.deepEqual(msgs().filter((m) => m.kind === 'waiting').map((m) => (m.waiting as any).state), ['done', 'done', 'pending']);
  hub.sendTo = reply;
  ai.state = 'ready';
  await runner.resumeWaiting();
  await tick(20);
  const asks = hub.sent.filter((m: any) => m.t === 'ask');
  assert.equal(asks.length, 2);
  for (const a of asks) assert.match(a.system, /질문이 2개[^]*1\. 맛집도 알려 줘\n2\. 숙소는\?/);
  assert.equal(msgs().at(-1)!.content, '둘 다 답해요');
});

test('API switch off, "멈추기" on the computer, and stop on the phone', async () => {
  const hub = fakeHub((m, say) => m.t === 'ask' && say({ t: 'error', code: 'stopped' }));
  const { runner, room, api, answerer, msgs } = await setup(hub, [claude], KEY);
  await runner.send(room.id, '안녕');
  assert.equal(msgs().at(-1)!.content, '맥북에서 멈췄어요');
  hub.mac.online = false;
  answerer.autoApi = false;
  await runner.send(room.id, '또');
  assert.equal(msgs().at(-1)!.kind, 'waiting');
  assert.equal(api.length, 0);

  const quiet = fakeHub();
  const c = await setup(quiet, [claude], KEY);
  const p = c.runner.send(c.room.id, '안녕');
  await tick(4);
  c.runner.stop(c.room.id);
  await p;
  assert.equal(quiet.sent.at(-1).t, 'stop');
  assert.equal(c.api.length, 0);
});

test('models and lines', () => {
  assert.equal(apiModel('claude-cli', ''), 'claude-sonnet-5-6');
  assert.equal(apiModel('claude-cli', 'opus'), 'claude-opus-5-6');
  assert.equal(apiModel('codex-cli', 'gpt-6-luna'), 'gpt-6-luna');
  assert.equal(apiModel('antigravity-cli', 'something'), 'gemini-3.6-flash');
  assert.equal(viaLine('Claude', { by: 'computer', device: '맥북' }), '');
});

test('two computers of the same kind keep their own names', () => {
  const a = { id: 'a', name: 'Work-MacBook-Pro.local', role: 'computer' };
  const b = { id: 'b', name: '집 맥북', role: 'computer' };
  assert.equal(pcName(a, [a, { id: 'p', name: '맥북 옆 아이폰', role: 'phone' }]), '맥북');
  assert.deepEqual([pcName(a, [a, b]), pcName(b, [a, b])], ['Work-MacBook-Pro', '집 맥북']);
});
