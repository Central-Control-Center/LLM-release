import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';
import { RoomRunner, makeRoom } from '../src/rooms.js';
import { SkillStore, parseSkillMd, parseGithubUrl, findGithubSkills, requestedSkill, skillsPrompt, targetOf, MARKER } from '../src/skills.js';
import { createApp } from '../server.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'llmcc-sk-'));
const SKILL = { name: 'systematic-debugging', description: '버그를 원인부터 찾을 때 써요', body: '1단계 재현\n2단계 범위 좁히기' };

test('SKILL.md front matter is read, quotes and CRLF included', () => {
  const s = parseSkillMd('---\r\nname: "pdf"\r\ndescription: PDF를 읽고 만들어요\r\nlicense: MIT\r\n---\r\n\r\n# PDF\r\n본문');
  assert.deepEqual(s, { name: 'pdf', description: 'PDF를 읽고 만들어요', body: '# PDF\n본문' });
  assert.equal(parseSkillMd('그냥 지침').body, '그냥 지침');
});

test('participants map to who a skill is given to', () => {
  assert.equal(targetOf({ provider: 'claude-cli' }), 'claude-cli');
  assert.equal(targetOf({ provider: 'groq' }), 'api');
  assert.equal(targetOf({ provider: 'manual', name: '피클 (Pickle)' }), 'pickle');
  assert.equal(targetOf({ provider: 'manual', name: 'Muse' }), 'muse');
  assert.equal(targetOf({ provider: 'manual', name: 'ChatGPT 앱' }), 'manual');
});

test('new skills come in off; scripts need a look before anyone gets them', () => {
  const lib = new SkillStore(path.join(tmp(), 'skills.json'), { home: tmp() });
  const s = lib.add({ ...SKILL, source: { kind: 'github', ref: 'obra/superpowers/skills/systematic-debugging' } });
  assert.equal(s.state, 'off');
  assert.equal(lib.update(s.id, { targets: { api: true } }).state, 'on');
  const d = lib.add({ name: 'docx', description: 'Word', body: 'x', hasScripts: true, source: { kind: 'github', ref: 'anthropics/skills/skills/docx' } });
  assert.equal(d.state, 'check');
  assert.throws(() => lib.update(d.id, { targets: { api: true } }), /스크립트/);
  lib.update(d.id, { reviewed: true });
  assert.equal(lib.update(d.id, { targets: { api: true } }).state, 'on');
  // Importing the same skill from the same place again updates it instead of doubling it.
  lib.add({ ...SKILL, body: '새 본문', source: { kind: 'github', ref: 'obra/superpowers/skills/systematic-debugging' } });
  assert.equal(lib.list().length, 2);
  assert.equal(lib.list()[0].body, '새 본문');
});

test('room overrides beat the library; check-state skills never go out', () => {
  const lib = new SkillStore(path.join(tmp(), 'skills.json'), { home: tmp() });
  const a = lib.add({ ...SKILL });
  const b = lib.add({ name: 'k-humanizer', description: '자연스러운 한국어', body: 'b' });
  lib.update(a.id, { targets: { api: true } });
  const agent = { provider: 'gemini', name: 'Gemini' };
  assert.deepEqual(lib.activeFor({}, agent).map((s) => s.name), ['systematic-debugging']);
  const room = { skills: { [a.id]: false, [b.id]: true } };
  assert.deepEqual(lib.activeFor(room, agent).map((s) => s.name), ['k-humanizer']);
});

test('CLI installs: written with a marker, removed when turned off, someone else\'s folder left alone', () => {
  const home = tmp();
  const lib = new SkillStore(path.join(tmp(), 'skills.json'), { home });
  const s = lib.add({ ...SKILL });
  lib.update(s.id, { targets: { 'claude-cli': true, 'codex-cli': true } });
  const dir = path.join(home, '.claude', 'skills', 'systematic-debugging');
  assert.match(fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8'), /name: systematic-debugging/);
  assert.ok(fs.existsSync(path.join(dir, MARKER)));
  // Our own installs don't show up as things to import.
  assert.equal(lib.scanLocal().length, 0);
  lib.update(s.id, { targets: { 'claude-cli': false } });
  assert.equal(fs.existsSync(dir), false);
  assert.ok(fs.existsSync(path.join(home, '.codex', 'skills', 'systematic-debugging', 'SKILL.md')));
  lib.remove(s.id);
  assert.equal(fs.existsSync(path.join(home, '.codex', 'skills', 'systematic-debugging')), false);

  // A folder the person made themselves: never overwritten or deleted.
  const theirs = path.join(home, '.gemini', 'skills', 'systematic-debugging');
  fs.mkdirSync(theirs, { recursive: true });
  fs.writeFileSync(path.join(theirs, 'SKILL.md'), '---\nname: systematic-debugging\ndescription: 내 버전\n---\n내 거');
  fs.writeFileSync(path.join(theirs, 'run.sh'), 'echo');
  const s2 = lib.add({ ...SKILL });
  assert.equal(lib.update(s2.id, { targets: { 'gemini-cli': true } }).installed['gemini-cli'], 'theirs');
  lib.update(s2.id, { targets: { 'gemini-cli': false } });
  assert.match(fs.readFileSync(path.join(theirs, 'SKILL.md'), 'utf8'), /내 거/);
  const found = lib.scanLocal();
  assert.equal(found.length, 1);
  assert.equal(found[0].description, '내 버전');
  assert.equal(found[0].hasScripts, true);
});

test('GitHub: URL forms and SKILL.md discovery with script detection', async () => {
  assert.deepEqual(parseGithubUrl('https://github.com/obra/superpowers'), { owner: 'obra', repo: 'superpowers', branch: '', dir: '' });
  assert.deepEqual(parseGithubUrl('github.com/anthropics/skills/tree/main/skills/docx'), { owner: 'anthropics', repo: 'skills', branch: 'main', dir: 'skills/docx' });
  assert.equal(parseGithubUrl('https://example.com/x/y'), null);
  const calls = [];
  const fake = async (url) => {
    calls.push(url);
    const ok = (body, json = true) => ({ ok: true, status: 200, json: async () => body, text: async () => (json ? JSON.stringify(body) : body) });
    if (url.endsWith('/repos/a/b')) return ok({ default_branch: 'main' });
    if (url.includes('/git/trees/')) return ok({ tree: [
      { type: 'blob', path: 'skills/one/SKILL.md' },
      { type: 'blob', path: 'skills/two/SKILL.md' },
      { type: 'blob', path: 'skills/two/scripts/run.py' },
      { type: 'blob', path: 'README.md' },
    ] });
    if (url.includes('raw.githubusercontent.com')) {
      const name = url.includes('/one/') ? 'one' : 'two';
      return ok(`---\nname: ${name}\ndescription: ${name} 설명\n---\n${name} 본문`, false);
    }
    return { ok: false, status: 404 };
  };
  const r = await findGithubSkills('https://github.com/a/b', { fetchImpl: fake });
  assert.equal(r.total, 2);
  assert.deepEqual(r.skills.map((s) => [s.name, s.hasScripts, s.source.ref]), [['one', false, 'a/b/skills/one'], ['two', true, 'a/b/skills/two']]);
  await assert.rejects(findGithubSkills('https://github.com/a/missing', { fetchImpl: fake }), /저장소를 찾지 못했어요/);
});

test('engine: AI asks for a skill, gets the body, and the room shows one line', async () => {
  const store = new Store(tmp());
  const lib = new SkillStore(path.join(tmp(), 'skills.json'), { home: tmp() });
  const s = lib.add({ ...SKILL });
  lib.update(s.id, { targets: { api: true } });
  const systems = [];
  const runner = new RoomRunner(store, {
    skills: lib,
    chatFn: async (provider, req) => {
      systems.push(req.system);
      return systems.length === 1 ? '스킬 읽기: systematic-debugging' : '재현부터 할게요';
    },
  });
  const room = store.saveRoom(makeRoom({ autoParticipants: false, participants: [{ name: 'Gemini', provider: 'gemini' }] }));
  runner.addHumanMessage?.(room.id, '빈 화면이 떠');
  const msg = await runner.agentTurn(room.id, room.participants[0].id);
  assert.equal(msg.content, '재현부터 할게요');
  assert.match(systems[0], /- systematic-debugging: 버그를 원인부터 찾을 때 써요/);
  assert.doesNotMatch(systems[0], /2단계 범위 좁히기/);
  assert.match(systems[1], /2단계 범위 좁히기/);
  const note = store.getRoom(room.id).messages.find((m) => m.kind === 'skill');
  assert.equal(note.author.name, 'Gemini가 스킬을 꺼내 썼어요');
  assert.equal(note.content, 'systematic-debugging');
});

test('engine: no skills on = prompt unchanged; copy & paste AIs get bodies', () => {
  assert.equal(skillsPrompt([]), '');
  const p = skillsPrompt([{ ...SKILL }], { manual: true });
  assert.match(p, /2단계 범위 좁히기/);
  assert.doesNotMatch(p, /스킬 읽기/);
  assert.equal(requestedSkill('스킬 읽기: "Systematic-Debugging"', [SKILL]).name, 'systematic-debugging');
  assert.equal(requestedSkill('답: 스킬 읽기: x', [SKILL]), null);
});

test('API: import, turn on for an AI, room override, delete', async () => {
  const home = tmp();
  const { server } = createApp({ dataDir: tmp(), home, livePoll: false, syncLive: false, available: async () => [] });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: await res.json() };
  };
  try {
    const empty = await call('GET', '/api/skills');
    assert.equal(empty.data.skills.length, 0);
    assert.ok(empty.data.targets.some((t) => t.id === 'pickle'));
    assert.ok(empty.data.packs.find((pk) => pk.id === 'assistants').count === 2);
    const pack = await call('POST', '/api/skills/find', { from: 'pack', pack: 'assistants' });
    assert.equal(pack.data.skills.length, 2);
    const added = await call('POST', '/api/skills', { items: pack.data.skills });
    assert.equal(added.status, 201);
    const id = added.data.added[0].id;
    assert.equal((await call('POST', '/api/skills', { name: '', description: 'x', body: 'y' })).status, 400);
    const on = await call('PATCH', `/api/skills/${id}`, { targets: { pickle: true, 'claude-cli': true } });
    assert.equal(on.data.state, 'on');
    assert.ok(fs.existsSync(path.join(home, '.claude', 'skills', '일정-정리-규칙', 'SKILL.md')));
    const room = (await call('POST', '/api/rooms', { autoParticipants: false })).data;
    const patched = await call('PATCH', `/api/rooms/${room.id}`, { skills: { [id]: false, bogus: true } });
    assert.deepEqual(patched.data.skills, { [id]: false });
    assert.equal((await call('PATCH', `/api/rooms/${room.id}`, { skills: null })).data.skills, undefined);
    assert.equal((await call('DELETE', `/api/skills/${id}`)).status, 200);
    assert.equal(fs.existsSync(path.join(home, '.claude', 'skills', '일정-정리-규칙')), false);
  } finally {
    server.close();
  }
});
