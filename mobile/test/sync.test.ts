// The phone's sync client against the real Mac app and relay from this repo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createApp } from '../../server.js';
import { createRelay } from '../../src/sync/relay.js';
import { makeSyncCrypto } from '../src/core/crypto.ts';
import { AppStore, MemoryKV, MemorySecrets } from '../src/core/store.ts';
import { SyncClient, checkRelayUrl } from '../src/core/sync.ts';
import { makeRoom, newId } from '../src/core/rooms.ts';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'llmcc-mobile-'));
const KDF = { alg: 'pbkdf2-sha256', iter: 1000 };
const HOME = path.resolve(import.meta.dirname, '../../test/fixtures/home');

async function listen(server: any) {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${server.address().port}`;
}

async function phone(name = 'iPhone') {
  const kv = new MemoryKV();
  const secrets = new MemorySecrets();
  const store = new AppStore(kv, secrets);
  await store.load();
  const sync = new SyncClient({ store, kv, secrets, crypto: makeSyncCrypto(crypto as any), randomBytes: (n) => new Uint8Array(crypto.randomBytes(n)), kdf: KDF, deviceName: name });
  await sync.load();
  return { kv, secrets, store, sync };
}

test('relay address rules match the Mac app', () => {
  assert.doesNotThrow(() => checkRelayUrl('https://relay.example.com'));
  assert.doesNotThrow(() => checkRelayUrl('http://192.168.0.12:4318'));
  assert.doesNotThrow(() => checkRelayUrl('http://my-mac.tail1234.ts.net:4318'));
  assert.throws(() => checkRelayUrl('http://relay.example.com'), /https/);
});

test('phone and Mac sync rooms, messages, deletes and opted-in keys both ways', async () => {
  const relay = createRelay({ dir: tmp(), minIter: 1000 });
  const relayUrl = await listen(relay.server);
  const mac = createApp({ available: async () => [], dataDir: tmp(), home: HOME, syncLive: false, syncKdf: KDF, deviceName: 'Mac' } as any);
  const macUrl = await listen(mac.server);
  const j = async (method: string, url: string, body?: unknown) => {
    const res = await fetch(macUrl + url, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: (await res.json()) as any };
  };
  const p = await phone();
  try {
    const { body: room } = await j('POST', '/api/rooms', { title: '여행 계획', participants: [{ name: 'Gemini', provider: 'gemini' }] });
    await j('POST', `/api/rooms/${room.id}/messages`, { content: '부산 2박 일정 짜 줘', respond: 'none' });
    mac.store.saveSettings({ GEMINI_API_KEY: 'gm-secret-1234' });
    assert.equal((await j('POST', '/api/sync/signup', { server: relayUrl, username: 'alice', password: 'correct horse battery' })).status, 201);

    // Phone has a room of its own before logging in: it gets uploaded.
    const mine = makeRoom({ title: '폰에서 만든 방', participants: [{ name: 'Groq', provider: 'groq' }] });
    await p.store.saveRoom(mine);

    await assert.rejects(p.sync.logIn({ server: relayUrl, username: 'alice', password: 'wrong wrong wrong' }), /비밀번호/);
    const info = await p.sync.logIn({ server: relayUrl, username: 'Alice', password: 'correct horse battery' });
    assert.equal(info.signedIn, true);
    assert.equal(p.store.getRoom(room.id)?.messages[0].content, '부산 2박 일정 짜 줘');
    assert.equal(p.store.getSettings().GEMINI_API_KEY, undefined); // keys only when opted in
    assert.ok(p.store.listSessions().length > 0, 'Mac CLI session snapshots arrive');
    assert.ok(p.store.listSessions().every((s) => s.device === 'Mac'));

    // Phone adds a message (with a picture); Mac renames the room meanwhile.
    const r = p.store.getRoom(room.id)!;
    const imgId = newId('img_');
    await p.store.writeImage(imgId, { mime: 'image/png', data: Buffer.from('fakepng').toString('base64') });
    r.messages.push({ id: newId('m_'), createdAt: new Date().toISOString(), author: { type: 'human', id: 'human', name: 'You' }, content: '폰에서 추가', images: [{ id: imgId, mime: 'image/png' }] });
    await p.store.saveRoom(r);
    await j('PATCH', `/api/rooms/${room.id}`, { title: '부산 여행' });
    await p.sync.syncNow();
    await j('POST', '/api/sync/now');
    await p.sync.syncNow();
    const a = mac.store.getRoom(room.id);
    const b = p.store.getRoom(room.id)!;
    assert.equal(a.title, '부산 여행');
    assert.equal(b.title, '부산 여행');
    assert.deepEqual(a.messages.map((m: any) => m.id), b.messages.map((m) => m.id));
    assert.ok(mac.store.getRoom(mine.id), 'phone room reached the Mac');
    assert.equal(mac.store.getRoom(mine.id).participants[0].provider, 'groq');

    // Opt in to key sync on both.
    await j('PUT', '/api/sync/options', { secrets: true });
    await p.sync.setOptions({ secrets: true });
    await j('POST', '/api/sync/now');
    await p.sync.syncNow();
    assert.equal(p.store.getSettings().GEMINI_API_KEY, 'gm-secret-1234');
    assert.equal(await p.secrets.get('GEMINI_API_KEY'), 'gm-secret-1234', 'stored in the secret store');
    assert.ok(![...p.kv.map.values()].some((v) => v.includes('gm-secret')), 'never in plain storage');

    // Delete on the phone → gone on the Mac.
    await p.store.deleteRoom(room.id);
    await p.sync.syncNow();
    await j('POST', '/api/sync/now');
    assert.equal(mac.store.getRoom(room.id), null);

    // A second phone login sees the same data; logout keeps local rooms.
    const devs = await p.sync.devices();
    assert.deepEqual(devs.map((d) => d.name).sort(), ['Mac', 'iPhone']);
    await p.sync.logOut();
    assert.equal(p.sync.signedIn, false);
    assert.equal(await p.secrets.get('sync.account'), null);
    assert.ok(p.store.getRoom(mine.id));
    assert.equal(p.store.listSessions().length, 0);
  } finally {
    mac.server.close();
    relay.server.close();
  }
});

test('a sign-in the server ended, or one left over from a reinstall, does not block signing in', async () => {
  const relay = createRelay({ dir: tmp(), minIter: 1000 });
  const server = await listen(relay.server);
  const who = { server, username: 'carol', password: 'correct horse battery' };
  const a = await phone('A');
  const b = await phone('B');
  try {
    await a.sync.signUp(who);
    await a.sync.setOptions({ secrets: true, secretKeys: ['GEMINI_API_KEY'] });
    await assert.rejects(() => a.sync.logIn(who), /이미 로그인/);
    await b.sync.logIn(who);
    const mine = makeRoom({ title: '내 방', participants: [{ name: 'Groq', provider: 'groq' }] });
    await a.store.saveRoom(mine);
    const lost = (await b.sync.devices()).find((d) => !d.current)!;
    await (b.sync as any).call('DELETE', `v1/devices/${lost.id}`);
    await assert.rejects(() => a.sync.syncNow(), { status: 401 });
    assert.equal((a.sync.info() as any).expired, true);
    await assert.rejects(() => a.sync.logIn({ ...who, password: 'not the password' }), { status: 401 });
    assert.equal(a.sync.signedIn, true); // a wrong password changes nothing
    await a.sync.logIn(who);
    assert.equal((a.sync.info() as any).expired, false);
    assert.deepEqual(a.sync.options.secretKeys, ['GEMINI_API_KEY']);
    await b.sync.syncNow();
    assert.ok(b.store.getRoom(mine.id));

    // The app is deleted and installed again: the keychain stays, the app's data is gone.
    const again = new SyncClient({ store: new AppStore(new MemoryKV(), a.secrets), kv: new MemoryKV(), secrets: a.secrets, crypto: makeSyncCrypto(crypto as any), randomBytes: (n) => new Uint8Array(crypto.randomBytes(n)), kdf: KDF });
    await again.load();
    assert.equal(again.signedIn, false);
    await again.logIn(who);
    // A normal restart keeps the sign-in.
    const restarted = new SyncClient({ store: a.store, kv: a.kv, secrets: a.secrets, crypto: makeSyncCrypto(crypto as any), randomBytes: (n) => new Uint8Array(crypto.randomBytes(n)), kdf: KDF });
    await restarted.load();
    assert.equal(restarted.signedIn, true);
  } finally {
    a.sync.stop();
    b.sync.stop();
    relay.server.close();
    relay.server.closeAllConnections?.();
  }
});
