// What a tapped notification gives back, in the shapes expo-notifications hands over.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readPush } from '../src/core/notification.ts';

const want = { kind: 'approval', ref: 'sealed', from: 'mac' };

test('iPhone: the computer is in from', () => {
  const body = { kind: 'approval', ref: 'sealed', from: 'mac' };
  assert.deepEqual(readPush(body), want);
  assert.deepEqual(readPush(null, { payload: { aps: {}, body } }), want);
});

test('Android: the computer is in sender, also next to the from Google adds itself', () => {
  const data = { kind: 'approval', ref: 'sealed', sender: 'mac' };
  assert.deepEqual(readPush(data), want);
  assert.deepEqual(readPush(null, { remoteMessage: { from: '123456789012', data } }), want);
  // Tapped with the app closed: everything Android was given comes in one object.
  assert.deepEqual(readPush({ ...data, from: '123456789012', 'google.message_id': '0:1', collapse_key: 'approval' }), want);
});

test('nothing of ours: no payload', () => {
  assert.equal(readPush(null), null);
  assert.equal(readPush({ from: '123456789012' }), null);
  assert.equal(readPush(null, { payload: { body: 'not json' } }), null);
  assert.equal(readPush(null, { payload: { body: 'null' } }), null);
});
