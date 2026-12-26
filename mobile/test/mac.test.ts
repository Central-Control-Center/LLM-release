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

test('phone starts the Mac Claude login and sends the one-time code', async () => {
  const seen: any[] = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push([req.method, req.url, body ? JSON.parse(body) : null]);
      const send = (code: number, d: unknown) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(d));
      if (req.url === '/api/accounts/claude-cli') return send(200, { status: 'needs-login', plan: '', model: 'sonnet', expired: true });
      if (req.url === '/api/accounts/claude-cli/login/code') return body.includes('bad') ? send(400, { error: '코드가 맞지 않아요' }) : send(200, { step: 'check', codeSent: true });
      if (req.url === '/api/accounts/claude-cli/login') return send(200, { step: 'browser', url: 'https://claude.ai/oauth/authorize?x=1', takesCode: true, from: 'phone' });
      send(404, {});
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const mac = new MacClient({ base: `http://127.0.0.1:${(server.address() as any).port}`, token: 't', name: 'Mac' });
  try {
    assert.equal((await mac.claudeAccount())!.expired, true);
    assert.equal((await mac.startClaudeLogin()).url.startsWith('https://claude.ai/'), true);
    assert.equal((await mac.sendClaudeCode('abc#def')).step, 'check');
    await assert.rejects(mac.sendClaudeCode('bad'), /맞지 않아요/);
    await mac.cancelClaudeLogin();
    assert.deepEqual(seen[1], ['POST', '/api/accounts/claude-cli/login', { from: 'phone' }]);
    assert.deepEqual(seen[2][2], { code: 'abc#def' });
    assert.equal(seen.at(-1)[0], 'DELETE');
  } finally {
    server.close();
  }
  const old = http.createServer((_q, s) => s.writeHead(404, { 'content-type': 'application/json' }).end('{}'));
  await new Promise<void>((r) => old.listen(0, '127.0.0.1', r));
  try {
    assert.equal(await new MacClient({ base: `http://127.0.0.1:${(old.address() as any).port}`, token: 't', name: 'M' }).claudeAccount(), null, 'older Mac app');
  } finally {
    old.close();
  }
});
