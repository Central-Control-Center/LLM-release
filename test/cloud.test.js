import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('cloud start: pairing code only in the log, token kept on the disk, app behind the token', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lcc-cloud-'));
  process.env.LLMCC_DATA = dir;
  delete process.env.LLMCC_TOKEN;
  const { startCloud } = await import('../cloud/start.js');
  const lines = [];
  const { server, token } = await startCloud({ port: 0, host: '127.0.0.1', log: (l) => lines.push(l), appOptions: { livePoll: false, syncLive: false, outsideLive: false } });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal(fs.readFileSync(path.join(dir, 'token'), 'utf8').trim(), token);
    assert.equal((fs.statSync(path.join(dir, 'token')).mode & 0o777).toString(8), '600');
    const code = lines.join('\n').match(/연결 번호: (\d{6})/)[1];
    const hello = await (await fetch(base + '/pair')).json();
    assert.equal(hello.app, 'llm-control-center');
    assert.equal(hello.name, '클라우드 컴퓨터');
    assert.equal((await fetch(base + '/pair', { method: 'POST', body: JSON.stringify({ code: '000000' === code ? '111111' : '000000' }) })).status, 403);
    const got = await (await fetch(base + '/pair', { method: 'POST', body: JSON.stringify({ code }) })).json();
    assert.equal(got.token, token);
    assert.equal((await fetch(base + '/api/accounts/claude-cli')).status, 401);
    const acct = await fetch(base + '/api/accounts/claude-cli', { headers: { authorization: `Bearer ${token}` } });
    assert.equal(acct.status, 200);
    assert.doesNotMatch(lines.join('\n'), new RegExp(token), 'token never goes to the log');
  } finally {
    server.close();
  }
});
