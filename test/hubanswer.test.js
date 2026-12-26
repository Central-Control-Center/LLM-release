// This computer answering the owner's phone (src/hubAnswer.js), with a fake link and fake AIs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HubAnswer, resetTime } from '../src/hubAnswer.js';
import { claudeStream, subscriptionProblem } from '../src/cliProviders.js';

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
function setup(chatFn, ais = [{ id: 'claude-cli', name: 'Claude', status: 'ready', model: 'sonnet' }, { id: 'gemini', name: 'Gemini', status: 'ready' }, { id: 'codex-cli', name: 'Codex', status: 'needs-login' }]) {
  const sent = [];
  const link = { connected: true, statuses: [], setStatus: (s) => link.statuses.push(s), send: (to, m) => (sent.push({ to, ...m }), true) };
  const sync = { signedIn: true, options: { answer: true }, link };
  const h = new HubAnswer({ sync, store: { getSettings: () => ({}) }, chatFn, listAis: async () => ais });
  return { h, sent, link, sync };
}
const ask = (id = 'q1', extra = {}) => ({ t: 'ask', id, ai: 'claude-cli', model: 'sonnet', system: 's', messages: [{ role: 'user', content: '안녕' }], ...extra });

test('tells the other devices which signed-in AIs can answer, never API-key ones', async () => {
  const { h, link } = setup();
  await h.refresh();
  assert.deepEqual(link.statuses.at(-1).ais.map((a) => [a.id, a.state]), [['claude-cli', 'ready'], ['codex-cli', 'login']]);
  await h.refresh();
  assert.equal(link.statuses.length, 1, 'nothing is sent when nothing changed');
  h.close();
});

test('answers piece by piece and gives the whole answer at the end', async () => {
  const { h, sent } = setup(async (ai, req) => {
    assert.equal(ai, 'claude-cli');
    req.onText('부산');
    await tick(200);
    req.onText('부산 가요');
    await tick(200);
    return '부산 가요!';
  });
  h.handle('message', 'phone', ask());
  await tick(500);
  assert.deepEqual(sent.map((m) => m.t), ['ack', 'delta', 'delta', 'done']);
  assert.deepEqual([sent[1].at, sent[1].text, sent[2].at, sent[2].text, sent[3].text], [0, '부산', 2, ' 가요', '부산 가요!']);
  assert.ok(sent.every((m) => m.to === 'phone' && m.id === 'q1'));
  // Asked again after a lost connection: the finished answer, no second run.
  h.handle('message', 'phone', ask());
  assert.deepEqual(sent.slice(4).map((m) => m.t), ['ack', 'done']);
  h.close();
});

test('used-up plan and ended login come back as such', async () => {
  let msg = "You've hit your session limit · resets 6pm (Asia/Seoul)";
  const { h, sent, link } = setup(async () => {
    throw new Error(msg);
  });
  h.handle('message', 'phone', ask());
  await tick();
  assert.deepEqual([sent.at(-1).code, sent.at(-1).resets], ['limit', '18:00']);
  assert.equal(link.statuses.at(-1).ais[0].state, 'limit');
  msg = 'Not logged in · Please run /login';
  h.handle('message', 'phone', ask('q2'));
  await tick();
  assert.equal(sent.at(-1).code, 'login');
  h.close();
});

test('stop, "멈추기", turned off, too many at once, unknown AI', async () => {
  let aborted = 0;
  const { h, sent, sync } = setup((ai, req) => new Promise((_, no) => req.signal.addEventListener('abort', () => (aborted++, no(new Error('x'))))));
  h.handle('message', 'phone', ask('a'));
  h.handle('message', 'other', { t: 'stop', id: 'a' });
  assert.equal(aborted, 0, 'only the device that asked can stop it');
  h.handle('message', 'phone', { t: 'stop', id: 'a' });
  assert.equal(aborted, 1);
  for (const id of ['b', 'c', 'd', 'e']) h.handle('message', 'phone', ask(id));
  assert.equal(sent.at(-1).code, 'busy');
  h.stopAll();
  assert.equal(sent.filter((m) => m.code === 'stopped').length, 3);
  h.handle('message', 'phone', ask('f', { ai: 'anthropic' }));
  assert.equal(sent.at(-1).code, 'bad');
  sync.options.answer = false;
  h.handle('message', 'phone', ask('g'));
  assert.equal(sent.at(-1).code, 'off');
  await tick();
  h.close();
});

test("Claude Code's stream: text as it comes, errors in its own words", () => {
  const got = [];
  const r = claudeStream((t) => got.push(t));
  const line = (o) => JSON.stringify(o) + '\n';
  const d = (text) => line({ type: 'stream_event', event: { delta: { type: 'text_delta', text } } });
  const all = line({ type: 'system' }) + d('안') + d('녕') + line({ type: 'result', is_error: false, result: '안녕' });
  r.push(all.slice(0, 70));
  r.push(all.slice(70));
  assert.deepEqual(got, ['안', '안녕']);
  assert.equal(r.result(), '안녕');
  const e = claudeStream(() => {});
  e.push(line({ type: 'result', subtype: 'success', is_error: true, result: "You've hit your weekly limit" }));
  assert.throws(() => e.result(), /weekly limit/);
  assert.equal(subscriptionProblem("You've hit your Opus limit"), 'limit');
  assert.equal(subscriptionProblem('Credit balance is too low'), 'limit');
  assert.equal(subscriptionProblem('401 Invalid authentication credentials'), 'login');
  assert.equal(subscriptionProblem('spawn ENOENT'), null);
  assert.equal(resetTime('resets at 12:30am'), '00:30');
  assert.equal(resetTime('no time'), '');
});
