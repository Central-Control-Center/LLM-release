// Muse Code: Meta's official terminal agent, used through the person's own Meta
// account login (no API key). Figma v0.3.0 screens 30–31.
//
// We only ever run the unmodified `muse` binary. Its login credential works only
// inside Muse Code (Meta Model API terms 3.2), so this app never opens the file it
// is kept in: whether someone is signed in comes from asking `muse usage`.
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { flattenPrompt, run, which } from './cliProviders.js';
import { safeModelName } from './security.js';

const PROBE_TTL_MS = 60_000;
const PROBE_TIMEOUT_MS = 15_000;

// 'answered' after every reply, 'failed' with the error: the account row refreshes from these.
export const museEvents = new EventEmitter();

export function museExe(settings = {}, home = os.homedir()) {
  const set = settings.MUSE_CLI_PATH || process.env.MUSE_CLI_PATH;
  // The official installer puts it in ~/.local/bin, which may not be on PATH yet.
  return set ? which(set) : which('muse') || which(path.join(home, '.local', 'bin', 'muse'));
}

// An API key in the environment would win over the account login and bill per token.
export function museEnv() {
  const { META_API_KEY, ...env } = process.env;
  return env;
}

// Room turns are talk only: no file writes, no commands, no web, nothing kept on disk.
// Meta turns training on by default for subscriptions, so it is always set explicitly.
export function museArgs({ promptFile, model, training }) {
  return [
    'exec',
    '--no-session-log',
    '--disable-write',
    '--disable-shell',
    '--disable-web-tools',
    '--disable-reminders',
    '--disable-request-user-input',
    '--no-foreign-personal-context',
    '--approval-mode', 'never',
    '--contributor-mode', training ? 'on' : 'off',
    ...(model ? ['--model', model] : []),
    '--prompt-file', promptFile,
  ];
}

export const museCli = {
  label: 'Muse Code (Meta 로그인, 구독 필요)',
  defaultModel: '',
  free: false,
  configured: (s) => !!museExe(s),
  async chat(req, s) {
    const exe = museExe(s);
    if (!exe) throw new Error('Muse Code가 없어요. 설정 › AI 연결에서 Meta로 로그인해 주세요.');
    // muse takes the prompt as an argument or a regular file. A file keeps the chat out of the process list.
    const promptFile = path.join(os.tmpdir(), `llmcc-muse-${crypto.randomUUID()}.txt`);
    fs.writeFileSync(promptFile, flattenPrompt(req), { mode: 0o600, flag: 'wx' });
    try {
      const model = safeModelName(req.model || s.MUSE_MODEL);
      const out = await run(exe, museArgs({ promptFile, model, training: s.MUSE_TRAINING === true }), { signal: req.signal, env: museEnv() });
      museEvents.emit('answered');
      return out.trim();
    } catch (err) {
      museEvents.emit('failed', err);
      const help = PROBLEM_HELP[museProblem(err.message)];
      throw help ? new Error(help) : err;
    } finally {
      fs.rmSync(promptFile, { force: true });
    }
  },
  // The list depends on the account and country, so it always comes from Muse Code itself.
  async listModels(s) {
    const exe = museExe(s);
    if (!exe) return [];
    return parseModels(await run(exe, ['exec', '--list-models'], { timeoutMs: PROBE_TIMEOUT_MS, env: museEnv() }));
  },
};

export function parseModels(text) {
  return [...new Set(String(text).match(/\bmuse-(?:ember|spark|wonder)[\w.-]*/g) || [])].filter((m) => !/contributor/.test(m));
}

// Without a subscription a turn ends in "API error 402 … Billing verification failed … (billing_error)".
const NEEDS_SUBSCRIPTION = /payment_subscription_required|no_allowance|no subscription allowance|billing_error|billing verification failed|(?:no|without an?|requires?|needs?|inactive|expired)\s+(?:active\s+)?(?:muse code\s+)?subscription/i;
const SIGNED_OUT = /not logged in|not signed in|missing meta credentials|credential_rejected|muse login/i;

// What the room shows instead of Muse Code's English log, which can hold a billing link with the account's team id.
const PROBLEM_HELP = {
  'needs-subscription': 'Muse Code 구독이 없거나 결제를 확인해야 해요. 설정 › AI 연결에서 확인해 주세요.',
  'needs-login': 'Muse Code 로그인이 끝났어요. 설정 › AI 연결에서 다시 로그인해 주세요.',
};

// Error text → 'needs-subscription' | 'needs-login' | null (anything else, e.g. offline).
export function museProblem(message) {
  const m = String(message || '');
  if (NEEDS_SUBSCRIPTION.test(m)) return 'needs-subscription';
  if (SIGNED_OUT.test(m)) return 'needs-login';
  return null;
}

// `muse usage --json` → { plan, window: { percent, resetsAt }, weekly: {…} }. Missing parts stay null.
// The numbers sit under `allowance`, which is null when the account has no subscription.
export function parseUsage(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { plan: '', window: null, weekly: null };
  }
  const u = [data?.allowance, data?.usage, data].find((x) => x && typeof x === 'object') || {};
  const block = (b) => {
    const percent = Number(b?.usedPercent ?? b?.used_percent);
    if (b == null || !Number.isFinite(percent)) return null;
    const resetsAt = Number(b.resetsAtMs ?? b.resets_at_ms);
    return { percent: Math.max(0, Math.round(percent)), resetsAt: Number.isFinite(resetsAt) && resetsAt > 0 ? resetsAt : null };
  };
  return { plan: typeof u.tier === 'string' ? u.tier : '', window: block(u.window), weekly: block(u.weekly) };
}

// { status: not-installed | needs-login | needs-subscription | ready | unknown, usage?, error? }
// 'unknown' = installed, but Muse Code gave no clear answer (offline, timeout).
let cache = { key: '', at: 0, value: null };
export function forgetProbe() {
  cache = { key: '', at: 0, value: null };
}
export function probeMuse(settings = {}, { home, force = false } = {}) {
  const exe = museExe(settings, home);
  if (!exe) return Promise.resolve({ status: 'not-installed' });
  if (!force && cache.key === exe && Date.now() - cache.at < PROBE_TTL_MS) return cache.value;
  const value = run(exe, ['usage', '--json'], { timeoutMs: PROBE_TIMEOUT_MS, env: museEnv() }).then(
    (out) => ({ status: museProblem(out) || 'ready', usage: parseUsage(out) }),
    (err) => ({ status: museProblem(err.message) || 'unknown', error: err.message }),
  );
  cache = { key: exe, at: Date.now(), value };
  return value;
}
