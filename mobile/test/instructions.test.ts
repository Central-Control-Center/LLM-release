// 지침 on the phone: same prompt order and room exceptions as the Mac (test/instructions.test.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { systemPromptFor, instructionsPrompt, withAiInstruction, aiInstructionFor } from '../src/core/rooms.ts';
import { SHARED_KEYS } from '../src/core/store.ts';

const settings = { INSTRUCTIONS: '답은 한국어로\n코드 예시는 TypeScript로', AI_INSTRUCTIONS: withAiInstruction('', 'Claude', '이유를 먼저 말해요') };
const agent: any = { id: 'p1', name: '클듀', llm: 'Claude', provider: 'anthropic', model: 'x', persona: '검토자', enabled: true };
const room: any = { id: 'r', title: 't', topic: '주제', rules: '코드 예시는 Python으로', mode: 'lead', participants: [agent], messages: [] };

test('지침 sit between the topic and 역할/성격 · 방 규칙', () => {
  const sys = systemPromptFor(room, agent, settings);
  const at = (s: string) => sys.indexOf(s);
  assert.ok(at('대화 주제') < at('사용자의 기본 지침'));
  assert.ok(at('사용자의 기본 지침') < at('당신의 기본 지침'));
  assert.ok(at('당신의 기본 지침') < at('당신의 역할/성격:'));
  assert.ok(at('당신의 역할/성격:') < at('이 방의 규칙'));
});

test('room exceptions drop lines, all of it, or the AI ones', () => {
  assert.doesNotMatch(systemPromptFor({ ...room, instructionsMode: 'some', instructionsSkip: ['코드 예시는 TypeScript로'] }, agent, settings), /TypeScript/);
  assert.doesNotMatch(systemPromptFor({ ...room, instructionsMode: 'off' }, agent, settings), /사용자의 기본 지침/);
  assert.equal(instructionsPrompt({ ...room, instructionsMode: 'off', aiInstructions: false }, agent, settings), '');
});

test('AI 지침 are set and removed by name, and sync', () => {
  assert.equal(aiInstructionFor({ provider: 'anthropic' }, settings), '이유를 먼저 말해요');
  assert.equal(withAiInstruction(settings.AI_INSTRUCTIONS, 'claude', ''), '');
  assert.ok(SHARED_KEYS.includes('INSTRUCTIONS' as any) && SHARED_KEYS.includes('AI_INSTRUCTIONS' as any));
});
