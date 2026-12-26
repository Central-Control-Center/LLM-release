// 내 차례 and approvals over the hub (src/hubInbox.js), with a fake link and real files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server.js';
import { diffLines } from '../src/work.js';

const tick = (ms = 300) => new Promise((r) => setTimeout(r, ms));
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lcc-hubinbox-'));
  const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lcc-work-')));
  fs.writeFileSync(path.join(folder, 'a.js'), 'one\ntwo\nthree\n');
  const app = createApp({ dataDir: dir, home: dir, livePoll: false, outsideLive: false, syncLive: false, hubAis: async () => [] });
  app.store.saveSettings({ WORK: { enabled: true, folders: [{ path: folder, write: true }] } });
  const room = app.store.saveRoom({ id: 'room1', title: '앱 고치기', participants: [{ id: 'p1', name: 'Claude', provider: 'mock' }], messages: [], createdAt: new Date().toISOString() });
  const sent = [];
  const pushed = [];
  app.sync.account = { options: {}, deviceId: 'mac' };
  app.sync.link = { connected: true, devices: [{ id: 'phone', name: '다희 아이폰', online: true }], send: (to, m) => (sent.push({ to, ...m }), true), notify: (...a) => (pushed.push(a), true), setStatus() {}, stop() {} };
  const edit = () => app.edits.create({ roomId: room.id, roomTitle: room.title, agent: { id: 'p1', name: 'Claude' }, folder: { path: folder, write: true }, files: [{ path: 'a.js', content: 'one\n2\nthree\n' }] });
  const say = async (m, from = 'phone') => {
    sent.length = 0;
    app.sync.onLive('message', from, m);
    await tick(20);
    return sent.at(-1);
  };
  return { app, sent, pushed, edit, say, folder, room, close: () => app.server.close() };
}

test('the phone sees what waits, reads the change, approves and takes it back', async () => {
  const { app, sent, edit, say, folder, room, close } = setup();
  const e = edit();
  const box = await say({ t: 'inbox?' });
  assert.equal(box.canApprove, true);
  assert.deepEqual(box.approvals.map((a) => [a.id, a.roomTitle, a.files[0].path]), [[e.id, '앱 고치기', 'a.js']]);
  assert.ok(!JSON.stringify(box).includes('three'), 'file contents only when asked for');
  const d = await say({ t: 'edit?', id: 'q', edit: e.id });
  assert.deepEqual(d.files[0].lines, [{ k: ' ', s: 'one' }, { k: '-', s: 'two' }, { k: '+', s: '2' }, { k: ' ', s: 'three' }]);

  const ok = await say({ t: 'decide', id: 'd1', edit: e.id, decision: 'approve' });
  assert.deepEqual([ok.t, ok.id, ok.ok, ok.approval.state, ok.approval.by], ['decided', 'd1', true, 'applied', '다희 아이폰']);
  assert.equal(fs.readFileSync(path.join(folder, 'a.js'), 'utf8'), 'one\n2\nthree\n');
  assert.match(app.store.getRoom(room.id).messages.at(-1).content, /파일 1개를 고쳤어요/);
  // The answer got lost and the phone tries again: same result, nothing done twice.
  assert.equal((await say({ t: 'decide', id: 'd2', edit: e.id, decision: 'approve' })).ok, true);
  // Another phone is late.
  const late = await say({ t: 'decide', id: 'd3', edit: e.id, decision: 'reject' }, 'tablet');
  assert.deepEqual([late.ok, late.code, late.approval.state], [false, 'taken', 'applied']);
  assert.equal((await say({ t: 'decide', id: 'd4', edit: e.id, decision: 'revert' })).approval.state, 'reverted');
  assert.equal(fs.readFileSync(path.join(folder, 'a.js'), 'utf8'), 'one\ntwo\nthree\n');

  // Something new: the phone that is looking is told by itself, once.
  sent.length = 0;
  edit();
  app.hubInbox.changed();
  app.hubInbox.changed();
  await tick();
  assert.deepEqual(sent.map((m) => [m.t, m.approvals.length, m.recent.length]), [['inbox', 1, 1]]);
  app.hubInbox.changed();
  await tick();
  assert.equal(sent.length, 1);
  close();
});

test('a file that changed meanwhile is left alone, and the switch turns all of it off', async () => {
  const { app, pushed, edit, say, folder, close } = setup();
  const e = edit();
  fs.writeFileSync(path.join(folder, 'a.js'), 'mine\n');
  const r = await say({ t: 'decide', id: 'd', edit: e.id, decision: 'approve' });
  assert.deepEqual([r.ok, r.code], [false, 'conflict']);
  assert.equal(fs.readFileSync(path.join(folder, 'a.js'), 'utf8'), 'mine\n');
  const e2 = edit();
  app.sync.account.options.approve = false;
  assert.equal((await say({ t: 'decide', id: 'd', edit: e2.id, decision: 'approve' })).code, 'off');
  assert.equal((await say({ t: 'edit?', id: 'd', edit: e2.id })).gone, true);
  const box = await say({ t: 'inbox?' });
  assert.deepEqual([box.canApprove, box.approvals], [false, []]);
  app.notifier.notify({ kind: 'waiting', topic: 'approval', title: 'x', editId: e2.id });
  assert.equal(pushed.length, 0);
  for (const bad of [null, 'x', { t: 'decide' }, { t: 'decide', id: 'x', edit: '../../etc', decision: 'approve' }]) app.sync.onLive('message', 'phone', bad);
  close();
});

test('phones are woken with the kind and a count, again after the computer was off', async () => {
  const { app, pushed, edit, close } = setup();
  const e = edit();
  app.runner._emit(e.roomId, 'edit', { ...e, state: 'pending' });
  app.notifier.notify({ kind: 'done', title: '앱 고치기: 맡긴 일이 끝났어요', roomId: 'r1' });
  app.notifier.setPrefs({ rounds: true });
  app.notifier.notify({ kind: 'rounds', title: '한 바퀴' });
  assert.deepEqual(pushed.map((p) => p.slice(0, 2)), [['approval', 1], ['done', 1]]);
  assert.equal(pushed[0][2].edit, e.id);
  pushed.length = 0;
  app.sync.onLive('state', 'connected'); // just started, one still waiting
  app.sync.onLive('state', 'offline'); // a short break
  app.sync.onLive('state', 'connected');
  assert.deepEqual(pushed.map((p) => p.slice(0, 2)), [['approval', 1]]);
  app.notifier.setPrefs({ phone: false });
  app.notifier.notify({ kind: 'done', title: 'x' });
  assert.equal(pushed.length, 1);
  close();
});

test('diffLines keeps the order and leaves out what did not change', () => {
  const a = Array.from({ length: 30 }, (_, i) => `l${i}`);
  const b = [...a];
  b[5] = 'new';
  b.splice(20, 1);
  assert.deepEqual(diffLines(a.join('\n'), b.join('\n'), { around: 1 }).map((l) => l.k + l.s), [' l4', '-l5', '+new', ' l6', '…', ' l19', '-l20', ' l21']);
  assert.deepEqual(diffLines(null, 'x\ny\n').map((l) => l.k + l.s), ['+x', '+y']);
  assert.deepEqual(diffLines('x\n', 'x\n'), []);
});
