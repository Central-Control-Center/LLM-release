// "계정으로 연결" for Claude Code and Codex (Figma v0.3.0 28–29, phone M14).
//
// We only run the unmodified official programs, and only their own login commands:
// `claude auth login` opens Anthropic's page, `codex login` opens OpenAI's page.
// The login credential stays where each program keeps it; this app never opens it.
// Whether someone is signed in comes from asking the program (`claude auth status`,
// `codex login status`).
//
// Claude Code also prints a link for signing in from another device: approve there,
// and the page shows a one-time code to paste back. The code only works together with
// the secret the waiting Claude Code holds (PKCE), so the app hands it straight to that
// process's prompt and keeps no copy.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run, which } from './cliProviders.js';
import { safeModelName } from './security.js';

const INSTALL_TIMEOUT_MS = 10 * 60_000;
const LOGIN_TIMEOUT_MS = 15 * 60_000;
const PROBE_TTL_MS = 60_000;
const PROBE_TIMEOUT_MS = 15_000;

// The official installer puts both in ~/.local/bin, which may not be on PATH yet.
function findExe(settings, pathKey, bin, home = os.homedir()) {
  const set = settings[pathKey] || process.env[pathKey];
  return set ? which(set) : which(bin) || which(path.join(home, '.local', 'bin', bin));
}

// A key or token in the environment would win over the account login and bill per token.
const DROP = {
  'claude-cli': ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN'],
  'codex-cli': ['OPENAI_API_KEY', 'CODEX_API_KEY'],
};
export function accountEnv(id, extra = {}) {
  const env = { ...process.env, ...extra };
  for (const k of DROP[id] || []) delete env[k];
  return env;
}

const strip = (s) => String(s).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');

// ---- Claude Code ----
export function parseClaudeLogin(text) {
  return { url: strip(text).match(/https:\/\/(?:claude\.ai|platform\.claude\.com|claude\.com)(?:\/cai)?\/oauth\/authorize\?[^\s]+/)?.[0] || '' };
}
// `claude auth status --json` → { status, plan, expiresAt }
export function parseClaudeStatus(text) {
  let d;
  try {
    d = JSON.parse(strip(text));
  } catch {
    return { status: 'unknown' };
  }
  const method = String(d.authMethod || '').toLowerCase();
  const expiresAt = Date.parse(d.loginExpiresAt || '') || null;
  if (!d.loggedIn || method === 'none') return { status: 'needs-login', expiresAt };
  if (/api.?key|console/.test(method)) return { status: 'api-key', expiresAt }; // billed per token: not this row
  const plan = String(d.subscriptionType || d.subscription || d.plan || '');
  return { status: 'ready', plan: plan ? plan[0].toUpperCase() + plan.slice(1) : '', expiresAt };
}

// ---- Codex ----
export function parseCodexLogin(text) {
  return { url: strip(text).match(/https:\/\/auth\.openai\.com\/[^\s]+/)?.[0] || '' };
}
// `codex login status` prints one line; only a ChatGPT login uses the plan.
export function parseCodexStatus(text) {
  const t = strip(text);
  if (/not logged in/i.test(t)) return { status: 'needs-login' };
  if (/logged in using chatgpt/i.test(t)) return { status: 'ready', plan: '' };
  if (/logged in using an api key|api key/i.test(t)) return { status: 'api-key' };
  return { status: 'unknown' };
}
// `codex debug models` → listed models, best first.
export function parseCodexModels(text) {
  try {
    const list = JSON.parse(strip(text)).models || [];
    return list
      .filter((m) => m && m.slug && m.visibility !== 'hide')
      .sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99))
      .map((m) => ({ id: String(m.slug), name: String(m.display_name || m.slug), desc: String(m.description || '') }));
  } catch {
    return [];
  }
}

export const CLAUDE_MODELS = [
  { id: 'haiku', name: 'Haiku', desc: '가장 빠르고 사용량을 가장 적게 써요. 짧은 정리, 분류' },
  { id: 'sonnet', name: 'Sonnet', desc: '추천 · 대부분의 일에 충분해요. 글, 코드, 검토' },
  { id: 'opus', name: 'Opus', desc: '깊게 생각해요. 사용량이 몇 배 빨리 줄어요' },
];

export const ACCOUNT_KINDS = {
  'claude-cli': {
    name: 'Claude',
    pathKey: 'CLAUDE_CLI_PATH',
    bin: 'claude',
    modelKey: 'CLAUDE_MODEL',
    defaultModel: 'sonnet', // design 29: Sonnet unless the person picks another
    seenKey: 'CLAUDE_SEEN',
    installUrl: 'https://claude.ai/install.sh',
    installShell: '/bin/bash',
    installEnv: {},
    loginArgs: ['auth', 'login', '--claudeai'],
    takesCode: true,
    parseLogin: parseClaudeLogin,
    statusArgs: ['auth', 'status', '--json'],
    parseStatus: parseClaudeStatus,
    logoutArgs: ['auth', 'logout'],
  },
  'codex-cli': {
    name: 'ChatGPT',
    pathKey: 'CODEX_CLI_PATH',
    bin: 'codex',
    modelKey: 'CODEX_MODEL',
    defaultModel: '', // Codex picks
    seenKey: 'CODEX_SEEN',
    installUrl: 'https://chatgpt.com/codex/install.sh',
    installShell: '/bin/sh',
    installEnv: { CODEX_NON_INTERACTIVE: '1' },
    loginArgs: ['login'],
    takesCode: false,
    parseLogin: parseCodexLogin,
    statusArgs: ['login', 'status'],
    parseStatus: parseCodexStatus,
    logoutArgs: ['logout'],
  },
};

export function accountExe(id, settings = {}, home) {
  const k = ACCOUNT_KINDS[id];
  return k ? findExe(settings, k.pathKey, k.bin, home) : null;
}

// { status: not-installed | needs-login | api-key | ready | unknown, plan?, expiresAt? }
const cache = new Map();
export function forgetAccountProbe(id) {
  if (id) cache.delete(id);
  else cache.clear();
}
export function probeAccount(id, settings = {}, { home, force = false } = {}) {
  const k = ACCOUNT_KINDS[id];
  const exe = accountExe(id, settings, home);
  if (!exe) return Promise.resolve({ status: 'not-installed' });
  const hit = cache.get(id);
  if (!force && hit && hit.exe === exe && Date.now() - hit.at < PROBE_TTL_MS) return hit.value;
  const value = run(exe, k.statusArgs, { timeoutMs: PROBE_TIMEOUT_MS, env: accountEnv(id), withStderr: true }).then(
    (out) => k.parseStatus(out),
    // `codex login status` exits 1 when signed out; the text still says so.
    (err) => {
      const st = k.parseStatus(err.message);
      return st.status === 'unknown' ? { status: 'unknown', error: err.message } : st;
    },
  );
  cache.set(id, { exe, at: Date.now(), value });
  return value;
}

// Status for the "AI 연결" list. Someone who was signed in before stays connected while
// the program can't answer (offline); a login that ended shows "다시 로그인 필요".
export async function accountStatus(id, settings, home) {
  const k = ACCOUNT_KINDS[id];
  const probe = await probeAccount(id, settings, { home });
  const model = settings[k.modelKey] || k.defaultModel;
  if (probe.status === 'ready') return { status: 'ready', detail: '로그인됨', plan: probe.plan || '', usage: null, model };
  if (probe.status === 'unknown' && settings[k.seenKey]) return { status: 'ready', detail: '로그인 상태를 확인하지 못했어요', plan: '', usage: null, model };
  if (probe.status === 'not-installed') return { status: 'not-installed', detail: '로그인할 때 앱이 설치해요' };
  if (probe.status === 'api-key') return { status: 'needs-login', detail: 'API 키로 로그인되어 있어요. 구독으로 쓰려면 계정으로 로그인해 주세요' };
  return { status: 'needs-login', detail: '로그인이 필요해요', expired: !!settings[k.seenKey] };
}

export class CliAccount {
  constructor(id, { store, home, fetchImpl = (...a) => fetch(...a) }) {
    this.id = id;
    this.kind = ACCOUNT_KINDS[id];
    this.store = store;
    this.home = home;
    this.fetchImpl = fetchImpl;
    this.flow = null;
    this.child = null;
  }

  close() {
    this.cancelLogin();
  }

  exe() {
    return accountExe(this.id, this.store.getSettings(), this.home);
  }

  // ---- login ----
  loginState() {
    if (!this.flow) return { step: 'idle' };
    const { step, installing, url, error, status, codeSent, from } = this.flow;
    return { step, installing: !!installing, url: url || '', takesCode: this.kind.takesCode, codeSent: !!codeSent, from: from || 'mac', error: error || '', status: status || '' };
  }

  // from: 'phone' when the paired phone started it (the Mac then shows "휴대폰에서 로그인 중").
  startLogin({ from = 'mac' } = {}) {
    if (this.flow && ['install', 'browser', 'check'].includes(this.flow.step)) {
      if (from === 'phone') this.flow.from = 'phone';
      return this.loginState();
    }
    const flow = { step: 'install', from: from === 'phone' ? 'phone' : 'mac' };
    this.flow = flow;
    this._login(flow).catch((err) => {
      if (this.flow === flow) Object.assign(flow, { step: 'error', error: err.message });
    });
    return this.loginState();
  }

  // The one-time code from the approval page goes straight to the waiting program.
  submitCode(code) {
    const c = String(code || '').trim();
    if (!this.kind.takesCode) throw Object.assign(new Error('이 로그인은 코드를 받지 않아요.'), { status: 400 });
    if (!c || c.length > 400 || /\s/.test(c)) throw Object.assign(new Error('코드를 그대로 붙여 넣어 주세요.'), { status: 400 });
    const flow = this.flow;
    if (!flow || flow.step !== 'browser' || !this.child?.stdin?.writable) throw Object.assign(new Error('로그인이 기다리고 있지 않아요. 로그인 링크를 다시 열어 주세요.'), { status: 409 });
    this.child.stdin.write(c + '\n');
    flow.codeSent = true;
    return this.loginState();
  }

  cancelLogin() {
    this.flow = null;
    const child = this.child;
    this.child = null;
    if (child) killTree(child);
  }

  async _login(flow) {
    const live = () => this.flow === flow;
    let exe = this.exe();
    if (!exe) {
      flow.installing = true;
      await this._install(live);
      if (!live()) return;
      flow.installing = false;
      exe = this.exe();
      if (!exe) throw new Error(`설치는 끝났는데 ${this.kind.bin} 프로그램을 찾지 못했어요.`);
    }
    flow.step = 'browser';
    let out = '';
    // A login the phone started should not pop a browser on the Mac.
    const env = flow.from === 'phone' ? { BROWSER: 'true' } : {};
    await this._spawn(exe, this.kind.loginArgs, {
      live,
      timeoutMs: LOGIN_TIMEOUT_MS,
      env,
      onOutput: (d) => {
        out += d;
        const { url } = this.kind.parseLogin(out);
        if (url) flow.url = url;
        // Claude Code says so when a pasted code was wrong; the person can paste again.
        if (flow.codeSent && /doesn't look like|invalid|expired|try again/i.test(strip(d))) {
          flow.codeSent = false;
          flow.error = '코드가 맞지 않거나 시간이 지났어요. 링크를 다시 열어 새 코드를 받아 주세요.';
        }
      },
      failure: '로그인하지 못했어요.',
    });
    if (!live()) return;
    flow.step = 'check';
    flow.error = '';
    forgetAccountProbe(this.id);
    const st = await probeAccount(this.id, this.store.getSettings(), { home: this.home, force: true });
    if (!live()) return;
    if (st.status !== 'ready') throw new Error(st.status === 'api-key' ? 'API 키로 로그인됐어요. 구독 계정으로 다시 로그인해 주세요.' : '로그인이 끝나지 않았어요.');
    this.store.saveSettings({ [this.kind.seenKey]: true }, { silent: true });
    Object.assign(flow, { step: 'done', status: 'ready' });
  }

  async _install(live) {
    if (!['darwin', 'linux'].includes(process.platform)) throw new Error('이 컴퓨터에는 앱이 대신 설치할 수 없어요. 공식 안내대로 설치해 주세요.');
    const res = await this.fetchImpl(this.kind.installUrl, { signal: AbortSignal.timeout(30_000) });
    const script = await res.text();
    if (!res.ok || !script.startsWith('#!')) throw new Error('공식 설치 파일을 받지 못했어요. 인터넷 연결을 확인해 주세요.');
    if (!live()) return;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `llmcc-${this.kind.bin}-install-`));
    try {
      const file = path.join(dir, 'install.sh');
      fs.writeFileSync(file, script, { mode: 0o600 });
      await this._spawn(this.kind.installShell, [file], {
        live,
        timeoutMs: INSTALL_TIMEOUT_MS,
        env: { ...this.kind.installEnv, ...(this.home ? { HOME: this.home } : {}) },
        failure: '설치하지 못했어요.',
      });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  _spawn(cmd, args, { live, timeoutMs, onOutput = () => {}, env = {}, failure }) {
    return new Promise((resolve, reject) => {
      // Own process group, so cancelling also ends what it started. stdin stays open for the code.
      const child = spawn(cmd, args, { cwd: os.tmpdir(), env: accountEnv(this.id, env), stdio: ['pipe', 'pipe', 'pipe'], detached: true });
      this.child = child;
      child.stdin.on('error', () => {});
      let tail = '';
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        killTree(child);
      }, timeoutMs);
      child.stdout.on('data', (d) => onOutput(String(d)));
      child.stderr.on('data', (d) => {
        tail = (tail + d).slice(-300);
        onOutput(String(d)); // some programs print the link on stderr
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        reject(new Error(`${failure} ${err.message}`));
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (this.child === child) this.child = null;
        if (code === 0 || !live()) return resolve();
        reject(new Error(timedOut ? '시간이 지나서 멈췄어요.' : [failure, strip(tail).trim()].filter(Boolean).join(' ')));
      });
    });
  }

  async logout() {
    const exe = this.exe();
    if (exe) await run(exe, this.kind.logoutArgs, { timeoutMs: 15_000, env: accountEnv(this.id) });
    this.store.saveSettings({ [this.kind.seenKey]: null }, { silent: true });
    forgetAccountProbe(this.id);
  }

  // ---- choices ----
  prefs() {
    const s = this.store.getSettings();
    return { model: s[this.kind.modelKey] || this.kind.defaultModel };
  }

  setPrefs(body = {}) {
    if ('model' in body) this.store.saveSettings({ [this.kind.modelKey]: safeModelName(body.model) || null }, { silent: true }); // this computer only
    return this.prefs();
  }

  async models() {
    if (this.id === 'claude-cli') return CLAUDE_MODELS;
    const exe = this.exe();
    if (!exe) return [];
    return parseCodexModels(await run(exe, ['debug', 'models'], { timeoutMs: PROBE_TIMEOUT_MS, env: accountEnv(this.id) }).catch(() => ''));
  }

  async details() {
    const s = this.store.getSettings();
    const [st, models] = await Promise.all([accountStatus(this.id, s, this.home), this.models()]);
    return { ...this.prefs(), status: st.status, plan: st.plan || '', expired: !!st.expired, usage: null, models };
  }
}

function killTree(child) {
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    child.kill('SIGTERM');
  }
}
