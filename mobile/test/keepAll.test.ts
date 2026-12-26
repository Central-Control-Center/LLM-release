import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepAll } from '../src/ui/keepAll.ts';

const J = '\u2060';
test('keepAll joins letters inside a Korean word, not across spaces', () => {
  assert.equal(keepAll('대화방 열기'), `대${J}화${J}방 열${J}기`);
  assert.equal(keepAll('조식 포함 1박'), `조${J}식 포${J}함 1${J}박`);
  assert.equal(keepAll('AI를 불러요.'), `AI${J}를 불${J}러${J}요${J}.`);
  assert.equal(keepAll('https://github.com/o/r'), 'https://github.com/o/r');
  assert.equal(keepAll(keepAll('대화방')), keepAll('대화방'));
});
