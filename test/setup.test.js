import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setupStatus, recommend, readyProviders } from '../src/setup.js';
import { antigravityStatus, geminiCliLogin } from '../src/googleCli.js';
import { createApp } from '../server.js';

test('setup status detects keys, CLI installs and logins', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const settings = { GEMINI_CLI_PATH: path.join(home, 'none'), CODEX_CLI_PATH: path.join(home, 'none'), ANTIGRAVITY_CLI_PATH: path.join(home, 'none'), GROQ_API_KEY: 'gsk_x', OLLAMA_BASE_URL: 'http://127.0.0.1:9' };
  const items = await setupStatus(settings, { home });
  const by = (id) => items.find((i) => i.id === id);
  assert.equal(by('gemini-cli'), undefined); // not offered to someone who doesn't have it
  assert.equal(by('antigravity-cli').status, 'not-installed');
  assert.equal(by('codex-cli').status, 'not-installed');
  assert.equal(by('groq').status, 'ready');
  assert.equal(by('openrouter').status, 'needs-key');
  assert.equal(by('ollama').status, 'not-installed');
  assert.equal(by('huggingface').cost, 'paid');

  const free = recommend(items, 'free');
  assert.equal(free[0].id, 'groq'); // ready + free first
  assert.ok(free.filter((i) => i.cost === 'paid').every((i) => !i.fits));
  const local = recommend(items, 'local');
  assert.equal(local.find((i) => i.fits).id, 'ollama');
});

test('Gemini CLI: an old personal Google login no longer counts as ready', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const bin = path.join(home, 'gemini');
  fs.writeFileSync(bin, '#!/bin/sh\necho hi\n', { mode: 0o755 });
  assert.equal(geminiCliLogin(home, {}), 'needs-login');
  fs.mkdirSync(path.join(home, '.gemini'));
  fs.writeFileSync(path.join(home, '.gemini', 'oauth_creds.json'), '{}');
  assert.equal(geminiCliLogin(home, {}), 'ended');
  assert.equal(geminiCliLogin(home, { GOOGLE_CLOUD_PROJECT: 'work' }), 'ready'); // company license

  const settings = { GEMINI_CLI_PATH: bin, OLLAMA_BASE_URL: 'http://127.0.0.1:9' };
  const status = async () => (await setupStatus(settings, { home })).find((i) => i.id === 'gemini-cli');
  assert.equal((await status()).status, 'ended');
  assert.ok(!(await readyProviders(settings, { home })).some((i) => i.id === 'gemini-cli'));

  const auth = (selectedType) => fs.writeFileSync(path.join(home, '.gemini', 'settings.json'), JSON.stringify({ security: { auth: { selectedType } } }));
  auth('oauth-personal');
  assert.equal((await status()).status, 'ended');
  auth('gemini-api-key');
  assert.equal((await status()).status, 'ready');
});

test('Antigravity CLI: installed is not the same as signed in', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-'));
  const fake = (name, body) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    return antigravityStatus({ ANTIGRAVITY_CLI_PATH: file });
  };
  // Real wording of agy 1.6.4 when signed out.
  assert.equal((await fake('out', 'echo "Error: Please sign in to view available models. Launch the CLI without arguments to sign in." >&2; exit 1')).status, 'needs-login');
  assert.equal((await fake('in', 'echo gemini')).status, 'ready');
  assert.equal((await fake('offline', 'echo "dial tcp: no such host" >&2; exit 1')).status, 'ready');
  assert.equal((await antigravityStatus({ ANTIGRAVITY_CLI_PATH: path.join(dir, 'none') })).status, 'not-installed');
});

test('provider test endpoint reports success and failure', async () => {
  const { server } = createApp({
    available: async () => [],
    dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'd-')),
    chatFn: async (provider) => {
      if (provider === 'groq') throw new Error('401 invalid key');
      return '안녕하세요!';
    },
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const ok = await (await fetch(`${base}/api/providers/gemini-cli/test`, { method: 'POST' })).json();
    assert.equal(ok.ok, true);
    assert.equal(ok.reply, '안녕하세요!');
    const bad = await (await fetch(`${base}/api/providers/groq/test`, { method: 'POST' })).json();
    assert.deepEqual(bad, { ok: false, error: '401 invalid key' });
    const setup = await (await fetch(`${base}/api/setup?need=local`)).json();
    assert.ok(Array.isArray(setup) && setup.length >= 10);
    const models = await (await fetch(`${base}/api/providers/claude-cli/models`)).json();
    assert.deepEqual(models.models, ['sonnet', 'opus', 'haiku']);
  } finally {
    server.close();
  }
});
