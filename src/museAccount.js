// "Meta로 로그인": installs Muse Code when it is missing, runs its official login,
// and keeps the account's model, training and usage-alert choices (Figma v0.3.0 30–31).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run } from './cliProviders.js';
import { forgetProbe, museCli, museEnv, museEvents, museExe, museProblem, probeMuse } from './museCode.js';
import { safeModelName } from './security.js';

const INSTALL_URL = 'https://dev.meta.ai/install.sh';
const INSTALL_TIMEOUT_MS = 20 * 60_000; // about 500 MB
const LOGIN_TIMEOUT_MS = 15 * 60_000;
const REFRESH_EVERY_MS = 60_000;
const ALERT_PERCENT = 80;

// What `muse login` prints: the page to open and the code to compare.
export function parseLogin(text) {
  const url = String(text).match(/https:\/\/auth\.meta\.com\/[^\s\x1b]+/)?.[0] || '';
  const code = String(text).match(/^\s*([A-Z0-9]{4}-[A-Z0-9]{4})\s*$/m)?.[1] || '';
  return { url, code };
}

export class MuseAccount {
  constructor({ store, notifier, home, fetchImpl = (...a) => fetch(...a) }) {
    this.store = store;
    this.notifier = notifier;
    this.home = home;
    this.fetchImpl = fetchImpl;
    this.flow = null; // login in progress or its last result
    this.child = null;
    this.refreshedAt = 0;
    this.alerted = new Set(); // one alert per limit until it refills
    this.onAnswered = () => this.refresh().catch(() => {});
    this.onFailed = (err) => museProblem(err?.message) && forgetProbe();
    museEvents.on('answered', this.onAnswered);
    museEvents.on('failed', this.onFailed);
  }

  close() {
    museEvents.off('answered', this.onAnswered);
    museEvents.off('failed', this.onFailed);
    this.cancelLogin();
  }

  // ---- login ----
  loginState() {
    if (!this.flow) return { step: 'idle' };
    const { step, installing, url, code, error, status } = this.flow;
    return { step, installing: !!installing, url: url || '', code: code || '', error: error || '', status: status || '' };
  }

  startLogin() {
    if (this.flow && ['install', 'browser', 'check'].includes(this.flow.step)) return this.loginState();
    const flow = { step: 'install' };
    this.flow = flow;
    this._login(flow).catch((err) => {
      if (this.flow === flow) Object.assign(flow, { step: 'error', error: err.message });
    });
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
    let exe = museExe(this.store.getSettings(), this.home);
    if (!exe) {
      flow.installing = true;
      await this._install(live);
      if (!live()) return;
      flow.installing = false;
      exe = museExe(this.store.getSettings(), this.home);
      if (!exe) throw new Error('설치는 끝났는데 Muse Code를 찾지 못했어요.');
    }
    flow.step = 'browser';
    let out = '';
    await this._spawn(exe, ['login'], {
      live,
      timeoutMs: LOGIN_TIMEOUT_MS,
      onOutput: (d) => {
        out += d;
        Object.assign(flow, parseLogin(out));
      },
      failure: '승인을 받지 못했어요.',
    });
    if (!live()) return;
    flow.step = 'check';
    const { status } = await this.status({ force: true });
    if (!live()) return;
    if (status === 'needs-login') throw new Error('로그인이 끝나지 않았어요.');
    Object.assign(flow, { step: 'done', status });
  }

  async _install(live) {
    if (!['darwin', 'linux'].includes(process.platform)) throw new Error('이 컴퓨터에는 앱이 대신 설치할 수 없어요. dev.meta.ai에서 Muse Code를 설치해 주세요.');
    const res = await this.fetchImpl(INSTALL_URL, { signal: AbortSignal.timeout(30_000) });
    const script = await res.text();
    if (!res.ok || !script.startsWith('#!')) throw new Error('Meta 설치 파일을 받지 못했어요. 인터넷 연결을 확인해 주세요.');
    if (!live()) return;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'llmcc-muse-install-'));
    try {
      const file = path.join(dir, 'install.sh');
      fs.writeFileSync(file, script, { mode: 0o600 });
      // Leaves the person's shell files alone: the app finds ~/.local/bin/muse by itself.
      await this._spawn('/bin/bash', [file], {
        live,
        timeoutMs: INSTALL_TIMEOUT_MS,
        env: { MUSE_NO_MODIFY_PATH: '1', ...(this.home ? { HOME: this.home } : {}) },
        failure: '설치하지 못했어요.',
      });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  _spawn(cmd, args, { live, timeoutMs, onOutput = () => {}, env = {}, failure }) {
    return new Promise((resolve, reject) => {
      // Its own process group, so cancelling also ends what the script started.
      const child = spawn(cmd, args, { cwd: os.tmpdir(), env: { ...museEnv(), ...env }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
      this.child = child;
      let tail = '';
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        killTree(child);
      }, timeoutMs);
      child.stdout.on('data', (d) => onOutput(String(d)));
      child.stderr.on('data', (d) => (tail = (tail + d).slice(-300)));
      child.on('error', (err) => {
        clearTimeout(timer);
        reject(new Error(`${failure} ${err.message}`));
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (this.child === child) this.child = null;
        if (code === 0 || !live()) return resolve();
        reject(new Error(timedOut ? '시간이 지나서 멈췄어요.' : [failure, tail.trim()].filter(Boolean).join(' ')));
      });
    });
  }

  async logout() {
    const exe = museExe(this.store.getSettings(), this.home);
    if (exe) await run(exe, ['logout'], { timeoutMs: 15_000, env: museEnv() });
    this.store.saveSettings({ MUSE_SEEN: null }, { silent: true });
    forgetProbe();
  }

  // ---- status, usage, choices ----
  async status({ force = false } = {}) {
    const s = this.store.getSettings();
    const probe = await probeMuse(s, { home: this.home, force });
    if (probe.status === 'ready' && !s.MUSE_SEEN) this.store.saveSettings({ MUSE_SEEN: true }, { silent: true });
    return probe;
  }

  async refresh() {
    if (Date.now() - this.refreshedAt < REFRESH_EVERY_MS) return;
    this.refreshedAt = Date.now();
    this.checkAlert((await this.status({ force: true })).usage);
  }

  checkAlert(usage) {
    if (!usage || this.store.getSettings().MUSE_ALERT === false) return;
    for (const [part, label] of [['window', '5시간 한도'], ['weekly', '이번 주 한도']]) {
      const b = usage[part];
      if (!b) continue;
      const key = `${part}:${b.resetsAt}`;
      if (b.percent < ALERT_PERCENT || this.alerted.has(key)) continue;
      this.alerted.add(key);
      this.notifier?.notify({ kind: 'usage', title: `Muse Code ${label}를 ${b.percent}% 썼어요`, body: '다른 AI로 바꾸거나 다시 채워질 때까지 기다릴 수 있어요.', key: `muse-${key}` });
    }
  }

  prefs() {
    const s = this.store.getSettings();
    return { model: s.MUSE_MODEL || '', training: s.MUSE_TRAINING === true, alert: s.MUSE_ALERT !== false };
  }

  setPrefs(body) {
    const patch = {};
    if ('model' in body) patch.MUSE_MODEL = safeModelName(body.model) || null;
    if ('training' in body) patch.MUSE_TRAINING = body.training === true ? true : null;
    if ('alert' in body) patch.MUSE_ALERT = body.alert === false ? false : null;
    this.store.saveSettings(patch, { silent: true }); // choices for this computer's login, not synced
    return this.prefs();
  }

  async details() {
    const [probe, models] = await Promise.all([this.status(), museCli.listModels(this.store.getSettings()).catch(() => [])]);
    return { ...this.prefs(), status: probe.status, usage: probe.usage || null, models };
  }
}

function killTree(child) {
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    child.kill('SIGTERM');
  }
}
