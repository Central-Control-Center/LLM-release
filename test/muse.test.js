import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chat, listModels } from '../src/providers.js';
import { forgetProbe, museProblem, parseModels, parseUsage } from '../src/museCode.js';
import { MuseAccount, parseLogin } from '../src/museAccount.js';
import { setupStatus } from '../src/setup.js';
import { makeParticipant } from '../src/rooms.js';
import { Store } from '../src/store.js';
import { createApp } from '../server.js';
import { museChoices, museModelName, splitAccounts } from '../public/aifilter.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'muse-'));

// Stands in for the real `muse`: a "signed-in" file decides what it answers.
const FAKE = `#!/usr/bin/env node
const fs = require('fs'), path = require('path');
const dir = path.dirname(process.argv[1]);
const has = (f) => fs.existsSync(path.join(dir, f));
const a = process.argv.slice(2);
if (a[0] === 'login') {
  console.log('Open this page to sign in:\\n  https://auth.meta.com/oauth/device/?code=ABCD-1234\\nconfirm this code matches:\\n  ABCD-1234\\n\\nWaiting for approval…');
  if (has('deny')) { console.error('denied'); process.exit(1); }
  const t = setInterval(() => { if (has('approve')) { clearInterval(t); fs.writeFileSync(path.join(dir, 'signed-in'), ''); } }, 20);
} else if (a[0] === 'logout') fs.rmSync(path.join(dir, 'signed-in'), { force: true });
else if (!has('signed-in')) { console.error('muse usage: not logged in: run \`muse login\` first'); process.exit(1); }
else if (a[0] === 'usage') console.log(fs.readFileSync(path.join(dir, 'usage.json'), 'utf8'));
else if (a.includes('--list-models')) console.log('muse-ember-1.1\\nmuse-spark-1.2\\nmuse-spark-1.3');
else if (has('no-plan')) { console.error('API error 402 Payment Required: Billing verification failed. Billing Issue. To use this API key, your team needs to resolve a billing issue first. https://dev.meta.ai/billing?team_id=123 (billing_error)'); process.exit(1); }
else {
  const file = a[a.indexOf('--prompt-file') + 1];
  console.error('muse: workspace root: x');
  console.log(JSON.stringify({ args: a, file, prompt: fs.readFileSync(file, 'utf8'), mode: fs.statSync(file).mode & 0o777, key: process.env.META_API_KEY || null }));
}
`;
const usage = (win, week) => JSON.stringify({ tier: 'Everyday', window: { usedPercent: win, resetsAtMs: 1797970000000, windowDurationMins: 300 }, weekly: { usedPercent: week, resetsAtMs: 1798300000000 } });
function fakeMuse({ signedIn = false } = {}) {
  const dir = tmp();
  const bin = path.join(dir, 'muse');
  fs.writeFileSync(bin, FAKE, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'usage.json'), usage(18, 9));
  if (signedIn) fs.writeFileSync(path.join(dir, 'signed-in'), '');
  forgetProbe();
  return { dir, bin, touch: (f) => fs.writeFileSync(path.join(dir, f), ''), settings: { MUSE_CLI_PATH: bin } };
}
const until = async (fn) => {
  for (let i = 0; i < 200; i++) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('timed out');
};

test('a room turn runs muse with every tool off, training off and no API key', async () => {
  const m = fakeMuse({ signedIn: true });
  process.env.META_API_KEY = 'secret';
  try {
    const req = { model: '', system: '규칙', messages: [{ role: 'user', content: '안녕' }] };
    const r = JSON.parse(await chat('muse-cli', req, { ...m.settings, MUSE_MODEL: 'muse-spark-1.3' }));
    for (const f of ['--disable-write', '--disable-shell', '--disable-web-tools', '--no-session-log']) assert.ok(r.args.includes(f), f);
    assert.equal(r.args[r.args.indexOf('--contributor-mode') + 1], 'off');
    assert.equal(r.args[r.args.indexOf('--model') + 1], 'muse-spark-1.3');
    assert.match(r.prompt, /안녕/);
    assert.ok(!r.args.some((a) => a.includes('안녕'))); // the chat stays out of the process list
    assert.equal(r.mode, 0o600);
    assert.equal(r.key, null);
    assert.equal(fs.existsSync(r.file), false); // removed afterwards
    const own = JSON.parse(await chat('muse-cli', { ...req, model: 'muse-ember-1.1' }, { ...m.settings, MUSE_MODEL: 'muse-spark-1.3', MUSE_TRAINING: true }));
    assert.equal(own.args[own.args.indexOf('--model') + 1], 'muse-ember-1.1'); // the room's choice wins
    assert.equal(own.args[own.args.indexOf('--contributor-mode') + 1], 'on');
    assert.deepEqual(await listModels('muse-cli', m.settings), ['muse-ember-1.1', 'muse-spark-1.2', 'muse-spark-1.3']);
  } finally {
    delete process.env.META_API_KEY;
  }
});

test('setup status follows the account', async () => {
  const at = async (settings) => (await setupStatus({ OLLAMA_BASE_URL: 'http://127.0.0.1:9', ...settings }, { home: tmp() })).find((i) => i.id === 'muse-cli');
  assert.equal((await at({ MUSE_CLI_PATH: '/nope/muse' })).status, 'not-installed');
  const m = fakeMuse();
  assert.deepEqual([(await at(m.settings)).status, (await at(m.settings)).expired], ['needs-login', false]);
  assert.equal((await at({ ...m.settings, MUSE_SEEN: true })).expired, true);
  m.touch('signed-in');
  forgetProbe();
  const ready = await at(m.settings);
  assert.equal(ready.status, 'ready');
  assert.deepEqual(ready.usage, { plan: 'Everyday', window: { percent: 18, resetsAt: 1797970000000 }, weekly: { percent: 9, resetsAt: 1798300000000 } });
});

test('signed in without a subscription: not ready, and the room gets a short Korean line', async () => {
  const m = fakeMuse({ signedIn: true });
  m.touch('no-plan');
  // Printed by Muse Code 1.5.5 on a Mac for an account with no subscription; it exits 0.
  fs.writeFileSync(path.join(m.dir, 'usage.json'), '{"schemaVersion":1,"allowance":null,"reason":"no_allowance","hint":null}');
  const item = (await setupStatus({ OLLAMA_BASE_URL: 'http://127.0.0.1:9', ...m.settings }, { home: tmp() })).find((i) => i.id === 'muse-cli');
  assert.equal(item.status, 'needs-subscription');
  await assert.rejects(chat('muse-cli', { model: '', system: '', messages: [{ role: 'user', content: '안녕' }] }, m.settings), (err) => {
    assert.match(err.message, /구독이 없거나 결제를 확인/);
    assert.doesNotMatch(err.message, /team_id|402/);
    return true;
  });
});

test('login: shows the page and code, waits for approval, then signs out again', async () => {
  const m = fakeMuse();
  const { server } = createApp({ dataDir: tmp(), home: tmp(), available: async () => [], livePoll: false, syncLive: false, outsideLive: false });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const api = async (method, p, body) => (await fetch(base + p, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })).json();
  try {
    await api('PUT', '/settings', m.settings);
    await api('POST', '/accounts/muse-cli/login', {});
    const s = await until(async () => {
      const x = await api('GET', '/accounts/muse-cli/login');
      return x.code && x;
    });
    assert.deepEqual([s.step, s.url, s.code], ['browser', 'https://auth.meta.com/oauth/device/?code=ABCD-1234', 'ABCD-1234']);
    m.touch('approve');
    await until(async () => (await api('GET', '/accounts/muse-cli/login')).step === 'done');

    const saved = await api('PUT', '/accounts/muse-cli', { model: 'muse-ember-1.1', training: false, alert: false });
    assert.deepEqual(saved, { model: 'muse-ember-1.1', training: false, alert: false });
    const d = await api('GET', '/accounts/muse-cli');
    assert.deepEqual([d.status, d.model, d.alert, d.models.length], ['ready', 'muse-ember-1.1', false, 3]);

    await api('POST', '/accounts/muse-cli/logout', {});
    const item = (await api('GET', '/setup?fresh=1')).find((i) => i.id === 'muse-cli');
    assert.deepEqual([item.status, item.expired], ['needs-login', false]); // signing out on purpose is not "expired"
  } finally {
    server.close();
  }
});

test('login: a refusal and a cancel both end cleanly', async () => {
  const m = fakeMuse();
  const store = new Store(tmp());
  store.saveSettings(m.settings);
  const a = new MuseAccount({ store });
  try {
    m.touch('deny');
    a.startLogin();
    await until(() => a.loginState().step === 'error');
    assert.match(a.loginState().error, /승인을 받지 못했어요/);
    fs.rmSync(path.join(m.dir, 'deny'));
    a.startLogin();
    await until(() => a.loginState().code);
    const { pid } = a.child;
    a.cancelLogin();
    assert.equal(a.loginState().step, 'idle');
    await until(() => {
      try {
        process.kill(pid, 0);
        return false;
      } catch {
        return true;
      }
    });
  } finally {
    a.close();
  }
});

test('login installs Muse Code first when it is missing', async (t) => {
  const PATH = process.env.PATH;
  const home = tmp();
  const m = fakeMuse();
  m.touch('approve');
  // Only what the fake installer needs, so a real muse on this machine is not found.
  process.env.PATH = [path.dirname(process.execPath), '/usr/bin', '/bin'].join(':');
  t.after(() => (process.env.PATH = PATH));
  const store = new Store(tmp());
  const script = `#!/usr/bin/env bash\nset -e\n[ "$MUSE_NO_MODIFY_PATH" = 1 ]\nmkdir -p "$HOME/.local/bin"\ncp "${m.dir}"/* "$HOME/.local/bin/"\n`;
  const a = new MuseAccount({ store, home, fetchImpl: async (url) => (assert.equal(url, 'https://dev.meta.ai/install.sh'), new Response(script)) });
  try {
    assert.equal(a.startLogin().step, 'install');
    await until(() => ['done', 'error'].includes(a.loginState().step));
    assert.deepEqual([a.loginState().step, a.loginState().status], ['done', 'ready']);
    const b = new MuseAccount({ store, home: tmp(), fetchImpl: async () => new Response('<html>', { status: 200 }) });
    b.startLogin();
    await until(() => b.loginState().step === 'error');
    assert.match(b.loginState().error, /설치 파일을 받지 못했어요/); // never runs something that isn't a script
    b.close();
  } finally {
    a.close();
  }
});

test('one alert per limit once usage passes 80%', () => {
  const store = new Store(tmp());
  const sent = [];
  const a = new MuseAccount({ store, notifier: { notify: (n) => sent.push(n.title) } });
  const at = (percent, resetsAt = 1) => ({ window: { percent, resetsAt }, weekly: null });
  a.checkAlert(at(79));
  a.checkAlert(at(81));
  a.checkAlert(at(95));
  assert.deepEqual(sent, ['Muse Code 5시간 한도를 81% 썼어요']);
  a.checkAlert(at(85, 2)); // refilled, then used up again
  assert.equal(sent.length, 2);
  a.setPrefs({ alert: false });
  a.checkAlert(at(99, 3));
  assert.equal(sent.length, 2);
  a.close();
});

test('parsing: login page, usage, models, problems', () => {
  assert.deepEqual(parseLogin('Open https://evil.example/?code=ABCD-1234'), { url: '', code: '' });
  assert.deepEqual(parseUsage('not json'), { plan: '', window: null, weekly: null });
  assert.equal(parseUsage(`{"usage":${usage(120, 3)}}`).window.percent, 120);
  assert.equal(parseUsage(`{"schemaVersion":1,"allowance":${usage(18, 9)}}`).weekly.percent, 9);
  assert.deepEqual(parseModels('  muse-spark-1.3 (default)\n  muse-spark-1.3-contributor\n  muse-image-2'), ['muse-spark-1.3']);
  assert.equal(museProblem('payment_subscription_required'), 'needs-subscription');
  assert.equal(museProblem('missing meta credentials: run `muse login`'), 'needs-login');
  assert.equal(museProblem('network unreachable'), null);
});

test('Muse Code joins as a worker, unlike the copy & paste Muse app', () => {
  assert.equal(makeParticipant({ name: 'Muse Code', provider: 'muse-cli' }).role, 'worker');
  assert.equal(makeParticipant({ name: 'Muse', provider: 'manual' }).role, 'reviewer');
});

test('model choices: newest of each family, missing ones stay empty', () => {
  const c = museChoices(['muse-spark-1.2', 'muse-spark-1.10', 'muse-spark-1.3', 'muse-ember-1.1']);
  assert.deepEqual(c.map((x) => x.id), ['muse-ember-1.1', 'muse-spark-1.10', '']);
  assert.equal(museModelName('muse-spark-1.3'), 'Muse Spark 1.3');
  assert.equal(splitAccounts([{ id: 'a', account: true }, { id: 'b' }]).others.length, 1);
});
