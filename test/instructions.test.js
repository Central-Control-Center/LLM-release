// 지침 (Figma v0.3.0 26·27): 내 기본 지침, AI별 기본 지침, and a room's exceptions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeRoom, makeParticipant, systemPromptFor, instructionsPrompt, roomInstructionLines, aiInstructionFor, parseAiInstructions, serializeAiInstructions, RoomRunner } from '../src/rooms.js';
import { continueRoom } from '../src/continueRoom.js';
import { Store } from '../src/store.js';
import { SHARED_SETTING_KEYS } from '../src/sync/engine.js';

const settings = {
  INSTRUCTIONS: '답은 한국어로, 결론부터 써요\n모르면 모른다고 말해요\n코드 예시는 TypeScript로 써요',
  AI_INSTRUCTIONS: JSON.stringify({ Claude: '코드는 바꾸기 전에 이유를 먼저 말해요' }),
};
const claude = makeParticipant({ name: '클듀', provider: 'claude-cli', persona: '꼼꼼한 검토자' });
const gemini = makeParticipant({ name: 'Gemini', provider: 'gemini' });

test('both kinds of 지침 come after the topic and before 역할/성격 and 방 규칙', () => {
  const room = makeRoom({ title: 't', topic: '여행', rules: '코드 예시는 Python으로 쓰기', participants: [claude, gemini] });
  const sys = systemPromptFor(room, room.participants[0], settings);
  const at = (s) => sys.indexOf(s);
  assert.ok(at('대화 주제') < at('사용자의 기본 지침'));
  assert.ok(at('사용자의 기본 지침') < at('당신의 기본 지침'));
  assert.ok(at('당신의 기본 지침') < at('당신의 역할/성격:'));
  assert.ok(at('당신의 역할/성격:') < at('이 방의 규칙'));
  assert.ok(at('보안 규칙') < at('사용자의 기본 지침'), 'security rule stays first');
  assert.match(sys, /겹치면 뒤에 오는 지침/);
  // The AI one is matched by LLM name, so a nickname or a CLI still gets Claude's.
  assert.match(sys, /코드는 바꾸기 전에 이유를 먼저 말해요/);
  assert.doesNotMatch(systemPromptFor(room, room.participants[1], settings), /당신의 기본 지침/);
});

test('no 지침 saved = the prompt is unchanged', () => {
  const room = makeRoom({ title: 't', participants: [gemini] });
  assert.equal(instructionsPrompt(room, room.participants[0], {}), '');
  assert.equal(systemPromptFor(room, room.participants[0], {}), systemPromptFor(room, room.participants[0]));
});

test('a room can drop lines of 내 기본 지침, turn it off, or turn the AI ones off', () => {
  const room = makeRoom({ title: 't', participants: [claude] });
  assert.equal(roomInstructionLines(room, settings).length, 3);
  room.instructionsMode = 'some';
  room.instructionsSkip = ['코드 예시는 TypeScript로 써요'];
  assert.deepEqual(roomInstructionLines(room, settings), ['답은 한국어로, 결론부터 써요', '모르면 모른다고 말해요']);
  assert.doesNotMatch(systemPromptFor(room, room.participants[0], settings), /TypeScript/);
  room.instructionsMode = 'off';
  assert.doesNotMatch(systemPromptFor(room, room.participants[0], settings), /사용자의 기본 지침/);
  room.aiInstructions = false;
  assert.equal(instructionsPrompt(room, room.participants[0], settings), '');
});

test('AI_INSTRUCTIONS parsing is forgiving and case-insensitive', () => {
  assert.deepEqual(parseAiInstructions('not json'), {});
  assert.deepEqual(parseAiInstructions({ ' Claude ': ' a \n\n b ', Gemini: '' }), { Claude: 'a\nb' });
  assert.equal(serializeAiInstructions({ Gemini: '   ' }), null);
  assert.equal(aiInstructionFor({ llm: 'claude' }, settings), '코드는 바꾸기 전에 이유를 먼저 말해요');
});

test('continuing a room keeps its exceptions when rules carry over', () => {
  const room = makeRoom({ title: '방', participants: [claude] });
  Object.assign(room, { instructionsMode: 'some', instructionsSkip: ['x'], aiInstructions: false });
  room.messages.push({ id: 'm1', author: { type: 'human', name: 'You' }, content: 'hi', createdAt: new Date().toISOString() });
  const { room: next } = continueRoom(room, { summary: '요약' });
  assert.equal(next.instructionsMode, 'some');
  assert.deepEqual(next.instructionsSkip, ['x']);
  assert.equal(next.aiInstructions, false);
});

test('the runner sends the saved 지침 to the AI', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'llmcc-instr-'));
  const store = new Store(dir);
  store.saveSettings(settings);
  const room = store.saveRoom(makeRoom({ title: 't', autoParticipants: false, participants: [claude] }));
  let seen = '';
  const runner = new RoomRunner(store, { chatFn: async (_p, req) => ((seen = req.system), '네') });
  await runner.agentTurn(room.id, room.participants[0].id);
  assert.match(seen, /결론부터 써요/);
  assert.match(seen, /이유를 먼저 말해요/);
});

test('지침 sync between devices', () => {
  assert.ok(SHARED_SETTING_KEYS.includes('INSTRUCTIONS'));
  assert.ok(SHARED_SETTING_KEYS.includes('AI_INSTRUCTIONS'));
});
