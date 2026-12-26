import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterItems, tabCounts, groupItems, searchMatch } from '../public/aifilter.js';

const items = [
  { id: 'claude-cli', name: 'Claude Code', kind: 'cli', cost: 'paid', where: 'cloud', status: 'ready' },
  { id: 'gemini-cli', name: 'Gemini CLI', kind: 'cli', cost: 'free-quota', where: 'cloud', status: 'not-installed' },
  { id: 'exaone', name: '엑사원 (LG K-EXAONE)', kind: 'key', cost: 'free-quota', where: 'cloud', status: 'needs-key', method: 'LG 무료 키' },
  { id: 'ollama', name: 'Ollama', kind: 'local', cost: 'free', where: 'local', status: 'needs-setup' },
  { id: 'manual-pickle', name: '피클 (Pickle)', kind: 'manual', cost: 'free-quota', where: 'cloud', status: 'ready' },
];

test('method tabs filter by how the AI connects', () => {
  const ids = (tab) => filterItems(items, { tab }).map((i) => i.id);
  assert.deepEqual(ids('ready'), ['claude-cli', 'manual-pickle']);
  assert.deepEqual(ids('free'), ['gemini-cli', 'exaone', 'ollama']);
  assert.deepEqual(ids('login'), ['claude-cli', 'gemini-cli']);
  assert.deepEqual(ids('key'), ['exaone']);
  assert.deepEqual(ids('local'), ['ollama']);
  assert.deepEqual(ids('assistant'), ['manual-pickle']);
  assert.equal(ids('all').length, 5);
  assert.deepEqual(tabCounts(items), { all: 5, ready: 2, free: 3, login: 2, key: 1, local: 1, assistant: 1 });
});

test('search ignores the tab and knows Korean names', () => {
  assert.deepEqual(filterItems(items, { tab: 'key', query: '클로드' }).map((i) => i.id), ['claude-cli']);
  assert.deepEqual(filterItems(items, { tab: 'ready', query: '엑사' }).map((i) => i.id), ['exaone']);
  assert.ok(searchMatch(items[1], 'gemini cli'));
  assert.ok(searchMatch(items[4], '피클'));
  assert.deepEqual(filterItems(items, { query: '퍼플렉시티' }), []);
});

test('ready AIs are grouped first', () => {
  const g = groupItems(items);
  assert.deepEqual(g.map((x) => x.items.length), [2, 3]);
  assert.deepEqual(groupItems(items.filter((i) => i.status !== 'ready')).map((x) => x.title), ['설치하거나 키를 넣으면 써요']);
});
