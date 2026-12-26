import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AppStore, MemoryKV, MemorySecrets } from '../src/core/store.ts';
import { RoomRunner, makeRoom } from '../src/core/rooms.ts';
import { SkillStore, parseSkillMd, toSkillMd, findGithubSkills, packSkills, requestedSkill } from '../src/core/skills.ts';
import { chat } from '../src/core/providers.ts';

const md = '---\nname: 일정 정리\ndescription: 날짜를 표로 정리해요\n---\n\n요일과 함께 써요.';

test('SKILL.md round trip', () => {
  const s = parseSkillMd(md);
  assert.deepEqual(s, { name: '일정 정리', description: '날짜를 표로 정리해요', body: '요일과 함께 써요.' });
  assert.deepEqual(parseSkillMd(toSkillMd(s)), s);
});

test('library: on by default, scripts wait for a look, room switch wins', async () => {
  const skills = new SkillStore(new MemoryKV());
  await skills.load();
  const a = await skills.add({ ...parseSkillMd(md), source: { kind: 'manual', ref: '직접 씀' } });
  const b = await skills.add({ name: 'pdf', description: 'PDF', body: 'x', hasScripts: true, source: { kind: 'github', ref: 'anthropics/skills/skills/pdf' } });
  assert.equal(a.state, 'on');
  assert.equal(b.state, 'check');
  await assert.rejects(skills.update(b.id, { on: true }), /스크립트/);
  await skills.update(b.id, { reviewed: true });
  assert.equal(skills.get(b.id)!.state, 'off');
  const room = makeRoom({ participants: [{ name: 'Gemini', provider: 'gemini' }] });
  assert.deepEqual(skills.activeFor(room, room.participants[0]).map((s) => s.name), ['일정 정리']);
  room.skills = { [a.id]: false, [b.id]: true };
  assert.deepEqual(skills.activeFor(room, room.participants[0]).map((s) => s.name), ['pdf']);
  // same source again updates instead of adding a copy
  await skills.add({ ...parseSkillMd(md), body: '새 본문', source: { kind: 'manual', ref: '직접 씀' } });
  assert.equal(skills.list().length, 2);
  const again = new SkillStore((skills as any).kv);
  await again.load();
  assert.equal(again.get(a.id)!.body, '새 본문');
});

test('an AI asks for a skill body, then answers with it; a line says so', async () => {
  const store = new AppStore(new MemoryKV(), new MemorySecrets());
  await store.saveSettings({ GEMINI_API_KEY: 'k' });
  const skills = new SkillStore(new MemoryKV());
  await skills.load();
  await skills.add({ ...parseSkillMd(md), source: { kind: 'manual', ref: 'x' } });
  const systems: string[] = [];
  const fake = (async (_p: string, req: any) => {
    systems.push(req.system);
    return req.system.includes('지침이에요') ? '표로 정리했어요' : '스킬 읽기: 일정 정리';
  }) as typeof chat;
  const room = makeRoom({ participants: [{ name: 'Gemini', provider: 'gemini' }] });
  await store.saveRoom(room);
  await new RoomRunner(store, fake, skills).send(room.id, '일정 정리해 줘');
  const msgs = store.getRoom(room.id)!.messages;
  assert.deepEqual(msgs.map((m) => m.kind || m.author.name), ['You', 'skill', 'Gemini']);
  assert.equal(msgs[1].author.name, 'Gemini가 스킬을 꺼내 썼어요');
  assert.equal(msgs[2].content, '표로 정리했어요');
  assert.match(systems[0], /- 일정 정리: 날짜를 표로 정리해요/);
  assert.match(systems[1], /요일과 함께 써요/);
  assert.equal(requestedSkill('그냥 답이에요', [{ name: '일정 정리' }]), null);
});

test('GitHub import finds every SKILL.md and flags scripts', async () => {
  const fakeFetch = (async (url: string) => {
    const body = url.includes('/git/trees/')
      ? { tree: [{ type: 'blob', path: 'skills/a/SKILL.md' }, { type: 'blob', path: 'skills/b/SKILL.md' }, { type: 'blob', path: 'skills/b/run.py' }] }
      : url.startsWith('https://api.github.com/repos/') ? { default_branch: 'main' } : null;
    if (body) return new Response(JSON.stringify(body), { status: 200 });
    return new Response(url.includes('/a/') ? md : '---\nname: b\ndescription: B\n---\nbody', { status: 200 });
  }) as typeof fetch;
  const r = await findGithubSkills('https://github.com/o/r', { fetchImpl: fakeFetch });
  assert.equal(r.total, 2);
  assert.deepEqual(r.skills.map((s) => [s.name, s.hasScripts, s.source.ref]), [['일정 정리', false, 'o/r/skills/a'], ['b', true, 'o/r/skills/b']]);
  await assert.rejects(findGithubSkills('not a url'), /github.com/);
  const bundled = await packSkills('assistants');
  assert.deepEqual(bundled.map((s) => s.name), ['일정 정리 규칙', '피클 결과 검토표']);
});
