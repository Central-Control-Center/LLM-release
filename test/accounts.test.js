import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chat, listModels } from '../src/providers.js';
import { CliAccount, forgetAccountProbe, parseClaudeLogin, parseClaudeStatus, parseCodexModels, parseCodexStatus } from '../src/cliAccounts.js';
import { setupStatus } from '../src/setup.js';
import { Store } from '../src/store.js';
import { createApp } from '../server.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'acct-'));

// Stands in for the real `claude`: a "signed-in" file decides what it answers.
const FAKE_CLAUDE = `#!/usr/bin/env node
const fs = require('fs'), path = require('path');
const dir = path.dirname(process.argv[1]);
const has = (f) => fs.existsSync(path.join(dir, f));
const a = process.argv.slice(2);
if (a[0] === 'auth' && a[1] === 'status') {
  console.log(JSON.stringify(has('signed-in') ? { loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'max', loginExpiresAt: null } : { loggedIn: false, authMethod: 'none', loginExpiresAt: null }));
} else if (a[0] === 'auth' && a[1] === 'login') {
  fs.writeFileSync(path.join(dir, 'login-env.json'), JSON.stringify({ browser: process.env.BROWSER || null, key: process.env.ANTHROPIC_API_KEY || null }));
  console.log('Opening browser to sign in…\\nIf the browser didn\\'t open, visit:\\nhttps://claude.ai/oauth/authorize?code=true&client_id=x&state=s\\nPaste code here if prompted > ');
  process.stdin.setEncoding('utf8');
  let buf = '';
  process.stdin.on('data', (d) => {
    buf += d;
    if (!buf.includes('\\n')) return;
    const code = buf.trim(); buf = '';
    if (code === 'good#code') { fs.writeFileSync(path.join(dir, 'signed-in'), ''); process.exit(0); }
    console.log("That doesn't look like the full code. Copy all of it, including the # in the middle.\\nPaste code here if prompted > ");
  });
} else if (a[0] === 'auth' && a[1] === 'logout') fs.rmSync(path.join(dir, 'signed-in'), { force: true });
else {
  let input = '';
  process.stdin.on('data', (d) => (input += d)).on('end', () => console.log(JSON.stringify({ args: a, key: process.env.ANTHROPIC_API_KEY || null, input })));
}
`;
const FAKE_CODEX = `#!/usr/bin/env node
const fs = require('fs'), path = require('path');
const dir = path.dirname(process.argv[1]);
const has = (f) => fs.existsSync(path.join(dir, f));
const a = process.argv.slice(2);
if (a[0] === 'login' && a[1] === 'status') { if (has('signed-in')) console.error('Logged in using ChatGPT'); else { console.error('Not logged in'); process.exit(1); } }
else if (a[0] === 'login') {
  console.log('Starting local login server on http://localhost:1455.\\nIf your browser did not open, navigate to this URL to authenticate:\\n\\nhttps://auth.openai.com/oauth/authorize?response_type=code&client_id=app_x\\n');
  const t = setInterval(() => { if (has('approve')) { clearInterval(t); fs.writeFileSync(path.join(dir, 'signed-in'), ''); process.exit(0); } }, 20);
} else if (a[0] === 'logout') fs.rmSync(path.join(dir, 'signed-in'), { force: true });
else if (a[0] === 'debug' && a[1] === 'models') console.log(JSON.stringify({ models: [
  { slug: 'gpt-b', display_name: 'GPT-B', description: 'fast', visibility: 'list', priority: 2 },
  { slug: 'gpt-a', display_name: 'GPT-A', description: 'best', visibility: 'list', priority: 1 },
  { slug: 'hidden', display_name: 'H', visibility: 'hide', priority: 0 } ] }));
else console.log(JSON.stringify({ args: a, key: process.env.OPENAI_API_KEY || null }));
`;
function fake(script, name, { signedIn = false } = {}) {
  const dir = tmp();
  const bin = path.join(dir, name);
  fs.writeFileSync(bin, script, { mode: 0o755 });
  if (signedIn) fs.writeFileSync(path.join(dir, 'signed-in'), '');
  forgetAccountProbe();
  return { dir, bin, touch: (f) => fs.writeFileSync(path.join(dir, f), ''), read: (f) => fs.readFileSync(path.join(dir, f), 'utf8') };
}
const until = async (fn) => {
  for (let i = 0; i < 200; i++) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('timed out');
};

test('parsers read what the official programs print', () => {
  assert.equal(parseClaudeLogin('visit:\nhttps://claude.ai/oauth/authorize?code=true&x=1\nPaste').url, 'https://claude.ai/oauth/authorize?code=true&x=1');
  assert.equal(parseClaudeLogin('visit:\nhttps://claude.com/cai/oauth/authorize?code=true&y=2\nPaste').url, 'https://claude.com/cai/oauth/authorize?code=true&y=2', 'Claude Code 2.1.159 link');
  assert.deepEqual(parseClaudeStatus('{"loggedIn":true,"authMethod":"claude.ai","subscriptionType":"pro"}'), { status: 'ready', plan: 'Pro', expiresAt: null });
  assert.equal(parseClaudeStatus('{"loggedIn":true,"authMethod":"api_key"}').status, 'api-key');
  assert.equal(parseClaudeStatus('{"loggedIn":false,"authMethod":"none"}').status, 'needs-login');
  assert.equal(parseClaudeStatus('oops').status, 'unknown');
  assert.equal(parseCodexStatus('Logged in using ChatGPT').status, 'ready');
  assert.equal(parseCodexStatus('codex 종료 코드 1: Not logged in').status, 'needs-login');
  assert.equal(parseCodexStatus('Logged in using an API key - sk-***').status, 'api-key');
  assert.deepEqual(parseCodexModels('{"models":[{"slug":"b","priority":2},{"slug":"a","priority":1},{"slug":"h","visibility":"hide"}]}').map((m) => m.id), ['a', 'b']);
});

test('room turns use the account, never an API key, and the model picked in settings', async () => {
  const c = fake(FAKE_CLAUDE, 'claude', { signedIn: true });
  const x = fake(FAKE_CODEX, 'codex', { signedIn: true });
  process.env.ANTHROPIC_API_KEY = 'secret';
  process.env.OPENAI_API_KEY = 'secret';
  try {
    const req = { model: '', system: '', messages: [{ role: 'user', content: '안녕' }] };
    const r = JSON.parse(await chat('claude-cli', req, { CLAUDE_CLI_PATH: c.bin }));
    assert.equal(r.key, null);
    assert.equal(r.args[r.args.indexOf('--model') + 1], 'sonnet'); // default from design 29
    const o = JSON.parse(await chat('claude-cli', req, { CLAUDE_CLI_PATH: c.bin, CLAUDE_MODEL: 'haiku' }));
    assert.equal(o.args[o.args.indexOf('--model') + 1], 'haiku');
    const room = JSON.parse(await chat('claude-cli', { ...req, model: 'opus' }, { CLAUDE_CLI_PATH: c.bin, CLAUDE_MODEL: 'haiku' }));
    assert.equal(room.args[room.args.indexOf('--model') + 1], 'opus'); // the room's choice wins
    const g = JSON.parse(await chat('codex-cli', req, { CODEX_CLI_PATH: x.bin }));
    assert.equal(g.key, null);
    assert.ok(!g.args.includes('-m')); // Codex picks by default
    assert.deepEqual(await listModels('codex-cli', { CODEX_CLI_PATH: x.bin }), ['gpt-a', 'gpt-b']);
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.OPENAI_API_KEY;
  }
});

test('setup lists Claude and ChatGPT as account rows that follow the real login', async () => {
  const c = fake(FAKE_CLAUDE, 'claude');
  const x = fake(FAKE_CODEX, 'codex', { signedIn: true });
  const home = tmp();
  const at = async (settings) => {
    forgetAccountProbe();
    const items = await setupStatus({ OLLAMA_BASE_URL: 'http://127.0.0.1:9', CLAUDE_CLI_PATH: c.bin, CODEX_CLI_PATH: x.bin, ...settings }, { home });
    return Object.fromEntries(items.filter((i) => i.account).map((i) => [i.id, i]));
  };
  let s = await at({});
  assert.equal(s['claude-cli'].status, 'needs-login'); // installed but not signed in: no longer "ready"
  assert.equal(s['claude-cli'].accountName, 'Claude');
  assert.equal(s['codex-cli'].status, 'ready');
  assert.equal(s['codex-cli'].accountName, 'ChatGPT');
  s = await at({ CLAUDE_SEEN: true });
  assert.equal(s['claude-cli'].expired, true); // was signed in before: "다시 로그인 필요"
  c.touch('signed-in');
  s = await at({});
  assert.equal(s['claude-cli'].status, 'ready');
  assert.equal(s['claude-cli'].plan, 'Max');
  assert.equal(s['claude-cli'].model, 'sonnet');
  s = await at({ CLAUDE_CLI_PATH: path.join(tmp(), 'missing') });
  assert.equal(s['claude-cli'].status, 'not-installed');
});

test('Claude login: link from Claude Code, pasted code goes to its prompt, wrong code can be retried', async () => {
  const c = fake(FAKE_CLAUDE, 'claude');
  const store = new Store(tmp());
  store.saveSettings({ CLAUDE_CLI_PATH: c.bin });
  const acct = new CliAccount('claude-cli', { store, home: tmp() });
  process.env.ANTHROPIC_API_KEY = 'secret';
  try {
    acct.startLogin({ from: 'phone' });
    const s = await until(() => acct.loginState().url && acct.loginState());
    assert.equal(s.step, 'browser');
    assert.equal(s.from, 'phone');
    assert.equal(s.takesCode, true);
    assert.match(s.url, /^https:\/\/claude\.ai\/oauth\/authorize\?code=true/);
    const env = JSON.parse(c.read('login-env.json'));
    assert.equal(env.key, null);
    assert.equal(env.browser, 'true'); // phone-started login doesn't pop a browser on the Mac
    assert.throws(() => acct.submitCode('with space'), /그대로/);
    acct.submitCode('bad');
    await until(() => acct.loginState().error);
    assert.equal(acct.loginState().codeSent, false);
    acct.submitCode('good#code');
    const done = await until(() => acct.loginState().step === 'done' && acct.loginState());
    assert.equal(done.status, 'ready');
    assert.equal(store.getSettings().CLAUDE_SEEN, true);
    assert.throws(() => acct.submitCode('again'), /기다리고 있지 않아요/);
    await acct.logout();
    assert.equal(store.getSettings().CLAUDE_SEEN, undefined);
    assert.equal(fs.existsSync(path.join(c.dir, 'signed-in')), false);
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
    acct.close();
  }
});

test('missing program: the app installs it with the official script first', async () => {
  const home = tmp();
  const store = new Store(tmp());
  const fetched = [];
  const script = `#!/bin/sh\nmkdir -p "$HOME/.local/bin"\ncat > "$HOME/.local/bin/codex" <<'EOF'\n${FAKE_CODEX}EOF\nchmod +x "$HOME/.local/bin/codex"\n[ "$CODEX_NON_INTERACTIVE" = 1 ] || exit 3\n`;
  const fetchImpl = async (url) => {
    fetched.push(url);
    return { ok: true, text: async () => script };
  };
  const PATH = process.env.PATH;
  process.env.PATH = path.dirname(process.execPath) + ':/usr/bin:/bin'; // no codex on PATH
  const acct = new CliAccount('codex-cli', { store, home, fetchImpl });
  try {
    acct.startLogin();
    const s = await until(() => {
      const st = acct.loginState();
      if (st.step === 'error') throw new Error(st.error);
      return st.url && st;
    });
    assert.deepEqual(fetched, ['https://chatgpt.com/codex/install.sh']);
    assert.equal(s.takesCode, false);
    assert.ok(fs.existsSync(path.join(home, '.local', 'bin', 'codex')));
    fs.writeFileSync(path.join(home, '.local', 'bin', 'approve'), '');
    await until(() => acct.loginState().step === 'done');
    assert.equal(store.getSettings().CODEX_SEEN, true);
  } finally {
    process.env.PATH = PATH;
    acct.close();
  }
});

test('API: start, code, state, model and logout for Claude', async () => {
  const c = fake(FAKE_CLAUDE, 'claude');
  const dataDir = tmp();
  const { server } = createApp({ dataDir, home: tmp(), livePoll: false, outsideLive: false });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, p, body) => {
    const res = await fetch(base + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
  };
  try {
    await call('PUT', '/api/settings', { CLAUDE_CLI_PATH: c.bin });
    let r = await call('GET', '/api/accounts/claude-cli');
    assert.equal(r.body.status, 'needs-login');
    assert.equal(r.body.model, 'sonnet');
    assert.deepEqual(r.body.models.map((m) => m.id), ['haiku', 'sonnet', 'opus']);
    r = await call('POST', '/api/accounts/claude-cli/login/code', { code: 'x' });
    assert.equal(r.status, 409);
    await call('POST', '/api/accounts/claude-cli/login', { from: 'phone' });
    await until(async () => (await call('GET', '/api/accounts/claude-cli/login')).body.url);
    r = await call('POST', '/api/accounts/claude-cli/login/code', { code: 'good#code' });
    assert.equal(r.body.codeSent, true);
    await until(async () => (await call('GET', '/api/accounts/claude-cli/login')).body.step === 'done');
    r = await call('PUT', '/api/accounts/claude-cli', { model: 'haiku' });
    assert.equal(r.body.model, 'haiku');
    r = await call('PUT', '/api/accounts/claude-cli', { model: 'bad model;rm' });
    assert.equal(r.body.model, 'sonnet');
    r = await call('POST', '/api/accounts/claude-cli/logout', {});
    assert.equal(r.body.ok, true);
    r = await call('GET', '/api/accounts/nope-cli');
    assert.equal(r.status, 404);
  } finally {
    server.close();
  }
});
