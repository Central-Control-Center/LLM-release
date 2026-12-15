import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { makeSyncCrypto, KDF_DEFAULT } from '../src/core/crypto.ts';
// The Mac app's implementation: both sides must read each other's data.
import * as mac from '../../src/sync/crypto.js';

const C = makeSyncCrypto(crypto as any);
const kdf = { alg: 'pbkdf2-sha256', iter: 1000 };

test('derives the same keys as the Mac app', async () => {
  const salt = mac.randomSalt();
  const a = await C.deriveKeys('긴 비밀번호 문장입니다', salt, kdf);
  const b = mac.deriveKeys('긴 비밀번호 문장입니다', salt, kdf);
  assert.equal(a.authKey, b.authKey);
  assert.deepEqual(Buffer.from(a.kek), Buffer.from(b.kek));
});

test('account key wrapped on one side unwraps on the other', async () => {
  const salt = mac.randomSalt();
  const { kek } = await C.deriveKeys('pw-0123456789', salt, kdf);
  const mk = mac.newMasterKey();
  assert.deepEqual(Buffer.from(C.unwrapKey(kek, mac.wrapKey(Buffer.from(kek), mk))), mk);
  const mk2 = C.newMasterKey();
  assert.deepEqual(mac.unwrapKey(Buffer.from(kek), C.wrapKey(kek, mk2)), Buffer.from(mk2));
  assert.throws(() => C.unwrapKey(new Uint8Array(32), C.wrapKey(kek, mk2)), /비밀번호/);
});

test('batches (small and gzipped) round-trip both ways', () => {
  const mk = mac.newMasterKey();
  for (const records of [[{ k: 'room/r1/f/title', t: 'x', v: '여행' }], Array.from({ length: 50 }, (_, i) => ({ k: `room/r1/m/m${i}`, t: 'x', v: { id: `m${i}`, content: '긴 내용 '.repeat(20) } }))]) {
    assert.deepEqual(C.decryptBatch(new Uint8Array(mk), 'acc1', mac.encryptBatch(mk, 'acc1', records)), records);
    assert.deepEqual(mac.decryptBatch(mk, 'acc1', C.encryptBatch(new Uint8Array(mk), 'acc1', records)), records);
  }
  assert.throws(() => C.decryptBatch(new Uint8Array(mk), 'other-account', mac.encryptBatch(mk, 'acc1', [])));
});

test('default kdf matches the protocol', () => assert.deepEqual(KDF_DEFAULT, mac.KDF_DEFAULT));
