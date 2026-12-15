import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createPairing } from '../../desktop/phone.js';
import { pair, normalizeAddress, MacClient } from '../src/core/mac.ts';

test('address normalizing', () => {
  assert.equal(normalizeAddress('192.168.0.12'), 'http://192.168.0.12:4317');
  assert.equal(normalizeAddress('http://my-mac.tail1.ts.net:5000/'), 'http://my-mac.tail1.ts.net:5000');
  assert.throws(() => normalizeAddress('http://example.com'), /Wi-Fi/);
});

test('pairs with the Mac app pairing endpoint and calls /api with the token', async () => {
  const pairing = createPairing({ getToken: () => 'tok_123', name: 'Dahee Mac' });
  pairing.setEnabled(true);
  const server = http.createServer((req, res) => {
    if (pairing.handle(req, res)) return;
    if (req.headers.authorization !== 'Bearer tok_123') return void res.writeHead(401).end('{}');
    res.writeHead(req.url === '/api/inbox' ? 404 : 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(req.url === '/api/sessions' ? [{ id: 's1', title: 'x', source: 'claude', status: 'waiting' }] : {}));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const addr = `127.0.0.1:${(server.address() as any).port}`;
  try {
    await assert.rejects(pair(addr, '000000'), /맞지 않아요/);
    const link = await pair(addr, pairing.current()!.code);
    assert.deepEqual(link, { base: `http://${addr}`, token: 'tok_123', name: 'Dahee Mac' });
    const mac = new MacClient(link);
    assert.equal((await mac.sessions())[0].status, 'waiting');
    assert.deepEqual(await mac.inbox(), { approvals: [], waiting: [], tasks: [] }, 'older Mac app: empty inbox');
    pairing.setEnabled(false);
    await assert.rejects(pair(addr, '123456'), /휴대폰 연결을 먼저/);
  } finally {
    server.close();
  }
  await assert.rejects(pair(addr, '123456'), /맥에 닿지 않아요/);
});
