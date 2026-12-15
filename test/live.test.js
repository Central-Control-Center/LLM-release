// Orca보다 편하게: live session status, reopen in the original tool,
// "my turn" notifications, the lead's task board and 실제 작업 모드.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sessionStatus, waitingLine, resumeCommand, shq } from '../src/sessionStatus.js';
import { SessionLibrary } from '../src/importers/index.js';
import { Notifier, inQuietHours, validatePrefs } from '../src/notify.js';
import { EditStore, checkFolder, resolveInside, parseEdits, lineDelta } from '../src/work.js';
import { Store } from '../src/store.js';
import { createApp } from '../server.js';

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'llmcc-live-')));

test('session status from the session file: working, waiting, done, saved', () => {
  const now = 10_000_000;
  const s = (lastRole, ageMs, source = 'claude-code') => sessionStatus({ source, lastRole, mtimeMs: now - ageMs }, now);
  assert.equal(s('assistant', 5_000), 'working'); // still writing
  assert.equal(s('assistant', 60_000), 'waiting'); // AI spoke last, quiet
  assert.equal(s('assistant', 2 * 3600_000), 'done');
  assert.equal(s('user', 5 * 60_000), 'working'); // AI busy with the person's request
  assert.equal(s('user', 3600_000), 'done');
  assert.equal(s('assistant', 1000, 'chatgpt'), 'saved');
  assert.equal(waitingLine([{ role: 'assistant', content: '테스트를 추가했어요.\n커밋할까요?\n- 끝' }]), '커밋할까요?');
});

test('library list carries status, lastActivityAt and waitingFor', () => {
  const home = tmp();
  const dir = path.join(home, '.claude', 'projects', '-Users-me-app');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'abc-123.jsonl');
  fs.writeFileSync(
    file,
    [
      { type: 'user', cwd: '/x', message: { role: 'user', content: '고쳐 줘' } },
      { type: 'assistant', message: { role: 'assistant', content: '고쳤어요. 커밋할까요?' } },
    ].map((r) => JSON.stringify(r)).join('\n'),
  );
  let now = Date.now();
  const lib = new SessionLibrary({ home, importsDir: tmp(), now: () => now });
  assert.equal(lib.list()[0].status, 'working');
  now += 60_000;
  const [s] = lib.list();
  assert.equal(s.status, 'waiting');
  assert.equal(s.waitingFor, '고쳤어요. 커밋할까요?');
  assert.ok(s.lastActivityAt);
  assert.equal(lib.locate(s.id).kind, 'claude-code');
  assert.equal(lib.locate(Buffer.from('claude-code|/etc/passwd').toString('base64url')), null);
});

test('resume commands per tool, with the project folder quoted', () => {
  const cwd = tmp();
  assert.deepEqual(resumeCommand('claude-code', '/h/.claude/projects/p/3f2a9c-11.jsonl', { project: cwd }), {
    tool: 'Claude Code',
    command: `cd ${shq(cwd)} && claude --resume 3f2a9c-11`,
    cwd,
  });
  assert.equal(resumeCommand('codex', '/h/rollout-2026-12-01T09-00-00-0199a213-81c0-7800-8aa1-bbab2a035a53.jsonl').command, 'codex resume 0199a213-81c0-7800-8aa1-bbab2a035a53');
  assert.equal(resumeCommand('gemini-cli', '/h/session.json', { sessionId: 'g1' }).command, 'gemini --resume g1');
  assert.equal(resumeCommand('claude-code', "/h/x';rm -rf ~;'.jsonl"), null); // never builds an unsafe id
  assert.equal(resumeCommand('chatgpt', '/h/a.json'), null);
  assert.equal(shq("it's"), `'it'\\''s'`);
});

test('notifier: kinds can be turned off, quiet hours hold and summarize, ntfy gets the title only', async () => {
  const store = new Store(tmp());
  const sent = [];
  let now = new Date('2026-12-15T14:00:00');
  const n = new Notifier({ store, now: () => now, fetchImpl: async (url, opts) => sent.push({ url, body: JSON.parse(opts.body) }) });
  const got = [];
  n.on('notify', (x) => got.push(x));
  assert.ok(n.notify({ kind: 'waiting', title: 'Claude가 내 답을 기다려요', body: '비밀 내용' }));
  assert.equal(n.notify({ kind: 'rounds', title: 'r' }), null); // off by default
  assert.ok(n.notify({ kind: 'done', title: 'd', key: 'k' }));
  assert.equal(n.notify({ kind: 'done', title: 'd', key: 'k' }), null); // deduped
  assert.equal(got.length, 2);
  assert.equal(sent.length, 0); // ntfy off by default

  const prefs = n.setPrefs({ ntfy: true, quiet: true, quietStart: '23:00', quietEnd: '08:00' });
  assert.match(prefs.ntfyTopic, /^llmcc-[0-9a-f]{18}$/);
  n.notify({ kind: 'waiting', title: 'Muse가 내 답을 기다려요', body: '숙소비 28만 원' });
  assert.deepEqual(sent[0].body.title, 'Muse가 내 답을 기다려요');
  assert.doesNotMatch(JSON.stringify(sent[0].body), /숙소비/);
  assert.equal(sent[0].url, 'https://ntfy.sh');

  now = new Date('2026-12-15T23:30:00');
  assert.ok(inQuietHours(n.prefs(), now));
  assert.equal(n.notify({ kind: 'waiting', title: 'q' }).held, true);
  assert.equal(n.tick(), null); // still quiet
  now = new Date('2026-12-16T08:05:00');
  assert.match(n.tick().title, /알림 1개/);
  assert.equal(n.list('2026-12-16T08:00:00').length, 1);
  assert.throws(() => validatePrefs({ ntfyServer: 'http://x.example' }));
  assert.throws(() => validatePrefs({ ntfyTopic: 'short' }));
});

test('work mode: only real project folders, no escaping the folder', () => {
  const home = tmp();
  assert.throws(() => checkFolder(home, { home }), /홈 폴더/);
  assert.throws(() => checkFolder('/', { home }), /컴퓨터 전체/);
  assert.throws(() => checkFolder('relative/x', { home }), /전체 경로/);
  const proj = path.join(home, 'proj');
  fs.mkdirSync(proj);
  assert.equal(checkFolder('~/proj', { home }), proj);
  assert.throws(() => resolveInside(proj, '../x.txt'));
  assert.throws(() => resolveInside(proj, '/etc/passwd'));
  assert.throws(() => resolveInside(proj, '.git/config'));
  fs.symlinkSync(os.tmpdir(), path.join(proj, 'out'));
  assert.throws(() => resolveInside(proj, 'out/evil.txt'), /링크/);
  assert.equal(resolveInside(proj, 'src/new.js'), path.join(proj, 'src', 'new.js'));
  assert.deepEqual(lineDelta('a\nb\nc', 'a\nB\nc\nd'), { added: 2, removed: 1 });
  const { clean, files } = parseEdits('고칠게요.\n<<<EDIT path="a.txt">>>\nnew\n<<<END>>>');
  assert.equal(clean, '고칠게요.');
  assert.deepEqual(files, [{ path: 'a.txt', content: 'new' }]);
});

test('edit approvals: nothing changes until approved; conflicts are caught; revert restores', () => {
  const proj = tmp();
  fs.writeFileSync(path.join(proj, 'a.txt'), 'old\n');
  const edits = new EditStore(tmp());
  const folder = { path: proj, write: true };
  const agent = { id: 'p1', name: 'Claude' };
  const e = edits.create({ roomId: 'r_1', roomTitle: 't', agent, folder, files: [{ path: 'a.txt', content: 'new\n' }, { path: 'src/b.txt', content: 'b' }] });
  assert.equal(e.state, 'pending');
  assert.equal(fs.readFileSync(path.join(proj, 'a.txt'), 'utf8'), 'old\n');
  assert.throws(() => edits.decide(e.id, 'approve', null), /허락돼 있지 않아요/);
  assert.throws(() => edits.create({ roomId: 'r', agent, folder: { path: proj, write: false }, files: [{ path: 'a.txt', content: 'x' }] }), /읽기만/);
  assert.equal(edits.decide(e.id, 'approve', folder).state, 'applied');
  assert.equal(fs.readFileSync(path.join(proj, 'a.txt'), 'utf8'), 'new\n');
  assert.equal(fs.readFileSync(path.join(proj, 'src', 'b.txt'), 'utf8'), 'b');
  assert.equal(edits.decide(e.id, 'revert', folder).state, 'reverted');
  assert.equal(fs.readFileSync(path.join(proj, 'a.txt'), 'utf8'), 'old\n');
  assert.equal(fs.existsSync(path.join(proj, 'src', 'b.txt')), false);

  const e2 = edits.create({ roomId: 'r_1', agent, folder, files: [{ path: 'a.txt', content: 'two\n' }] });
  fs.writeFileSync(path.join(proj, 'a.txt'), 'someone else\n');
  assert.throws(() => edits.decide(e2.id, 'approve', folder), /바뀐 파일/);
  assert.equal(edits.get(e2.id).state, 'conflict');
  assert.equal(fs.readFileSync(path.join(proj, 'a.txt'), 'utf8'), 'someone else\n');
});

test('HTTP: lead hands out work → task board; an AI proposes an edit → approval in the inbox → applied', async () => {
  const home = tmp();
  const proj = path.join(home, 'proj');
  fs.mkdirSync(proj);
  fs.writeFileSync(path.join(proj, 'login.js'), 'submit();\nsubmit();\n');
  const opened = [];
  const app = createApp({
    dataDir: tmp(),
    home,
    livePoll: false,
    available: async () => [],
    opener: async (cmd) => (opened.push(cmd), { opened: true }),
    chatFn: async (_p, req) => {
      if (/JSON 한 개로만/.test(req.system)) return '{"plan":"나눠요","assign":[{"name":"Claude","task":"버그 고치기"},{"name":"Gemini","task":"검토"}]}';
      if (/이름은 "Claude"/.test(req.system) && /지금 할 일: 팀장이 맡긴 일/.test(req.system)) {
        assert.match(req.system, /실제 작업 모드/);
        assert.match(req.system, /login\.js/);
        return '고칠게요.\n<<<EDIT path="login.js">>>\nsubmit();\n<<<END>>>';
      }
      const name = req.system.match(/이름은 "(.+?)"/)?.[1];
      return `${name} ok`;
    },
  });
  const { server } = app;
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const j = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  try {
    assert.equal((await j('GET', '/api/work')).body.enabled, false);
    assert.equal((await j('POST', '/api/work/folders', { path: home })).status, 400);
    const w = (await j('POST', '/api/work/folders', { path: '~/proj', enable: true })).body;
    assert.equal(w.enabled, true);
    const { body: room } = await j('POST', '/api/rooms', { title: '로그인', autoParticipants: false, numberCheck: false, coverageCheck: false, participants: [{ name: 'Claude' }, { name: 'Gemini' }] });
    assert.equal((await j('PATCH', `/api/rooms/${room.id}`, { workFolder: '/etc' })).status, 400);
    assert.equal((await j('PATCH', `/api/rooms/${room.id}`, { workFolder: proj })).body.workFolder, proj);
    await j('POST', `/api/rooms/${room.id}/messages`, { content: 'login.js 오류 두 번 뜨는 거 고쳐 줘' });
    let r;
    for (let i = 0; i < 100; i++) {
      r = (await j('GET', `/api/rooms/${room.id}`)).body;
      if (!r.status.running && r.messages.some((m) => m.kind === 'synthesis')) break;
      await new Promise((ok) => setTimeout(ok, 20));
    }
    const tasks = (await j('GET', `/api/rooms/${room.id}/tasks`)).body;
    assert.deepEqual(tasks.map((t) => [t.title, t.owner, t.state]), [['버그 고치기', 'Claude', 'waiting'], ['검토', 'Gemini', 'done'], ['답 종합하기', 'Claude', 'done']]);
    const proposal = r.messages.find((m) => m.editId);
    assert.equal(proposal.content, '고칠게요.');
    assert.equal(fs.readFileSync(path.join(proj, 'login.js'), 'utf8'), 'submit();\nsubmit();\n'); // untouched

    const inbox = (await j('GET', '/api/inbox')).body;
    assert.equal(inbox.approvals.length, 1);
    assert.deepEqual(inbox.approvals[0].files, [{ path: 'login.js', added: 0, removed: 1, created: false }]);
    assert.equal(inbox.approvals[0].agent, 'Claude');
    assert.ok(inbox.tasks.some((t) => t.title === '버그 고치기' && t.state === 'waiting'));
    assert.ok(app.notifier.list().some((n) => n.kind === 'waiting' && /Claude가 파일 1개를 고치려 해요/.test(n.title)));

    const done = (await j('POST', `/api/approvals/${proposal.editId}`, { decision: 'approve' })).body;
    assert.equal(done.state, 'applied');
    assert.equal(fs.readFileSync(path.join(proj, 'login.js'), 'utf8'), 'submit();');
    assert.equal((await j('GET', `/api/rooms/${room.id}/tasks`)).body[0].state, 'done');
    assert.equal((await j('GET', '/api/inbox')).body.approvals.length, 0);
    assert.equal((await j('POST', `/api/approvals/${proposal.editId}`, { decision: 'approve' })).status, 400);
    assert.equal((await j('POST', `/api/approvals/${proposal.editId}`, { decision: 'revert' })).body.state, 'reverted');
    assert.equal(fs.readFileSync(path.join(proj, 'login.js'), 'utf8'), 'submit();\nsubmit();\n');

    // Turning the folder's permission off: the room stops offering edits.
    await j('DELETE', '/api/work/folders', { path: proj });
    assert.equal(app.runner._workFolder(app.store.getRoom(room.id)), null);

    // Notification settings round-trip
    assert.equal((await j('PUT', '/api/notify', { rounds: true })).body.rounds, true);
    assert.equal((await j('PUT', '/api/notify', { quietStart: '25:00' })).status, 400);
    assert.equal((await j('POST', '/api/notify/test')).body.title, '알림이 잘 와요');
  } finally {
    server.close();
  }
});

test('HTTP: open a session in its own tool', async () => {
  const home = path.join(path.dirname(new URL(import.meta.url).pathname), 'fixtures', 'home');
  const opened = [];
  const { server } = createApp({ dataDir: tmp(), home, livePoll: false, available: async () => [], opener: async (cmd) => (opened.push(cmd), { opened: true }) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const list = await (await fetch(base + '/api/sessions?source=claude-code')).json();
    assert.equal(list[0].status, 'done');
    const r = await (await fetch(base + `/api/sessions/${list[0].id}/open`, { method: 'POST' })).json();
    assert.equal(r.opened, true);
    assert.equal(r.command, 'claude --resume s1'); // its project folder isn't on this computer
    assert.deepEqual(opened, ['claude --resume s1']);
    const up = await (await fetch(base + '/api/sessions?source=codex')).json();
    const c = await (await fetch(base + `/api/sessions/${up[0].id}/open`, { method: 'POST' })).json();
    assert.equal(c.command, 'codex resume');
  } finally {
    server.close();
  }
});
