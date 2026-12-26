// Google's two CLIs: whether each one can really answer on this computer.
//
// Gemini CLI: Google ended "Login with Google" for personal accounts on 2026-06-18
// (developers.google.com/gemini-code-assist/docs/deprecations/code-assist-individuals).
// An old login file therefore proves nothing. It still works with an API key, Vertex AI,
// or a company license, which needs a Google Cloud project.
//
// Antigravity CLI replaced it. It has no "am I signed in" command, but `agy models` asks
// Google without using a model turn and says "Please sign in" when signed out.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run, which } from './cliProviders.js';

const PROBE_TTL_MS = 60_000;
const PROBE_TIMEOUT_MS = 15_000;

export const GEMINI_ENDED = '개인 Google 계정 로그인은 2026년 6월 18일에 끝났어요. 안티그래비티 CLI로 옮기거나 Gemini API 무료 키를 넣어 주세요.';

// 'ready' | 'ended' (personal Google login) | 'needs-login' (nothing chosen yet)
export function geminiCliLogin(home = os.homedir(), env = process.env) {
  const dir = path.join(home, '.gemini');
  let method = '';
  try {
    const s = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
    method = String(s.security?.auth?.selectedType || s.selectedAuthType || '');
  } catch {
    /* no settings yet */
  }
  if (/api-key|vertex/.test(method)) return 'ready';
  if (method.startsWith('oauth') || fs.existsSync(path.join(dir, 'oauth_creds.json'))) return env.GOOGLE_CLOUD_PROJECT ? 'ready' : 'ended';
  return env.GEMINI_API_KEY ? 'ready' : 'needs-login';
}

export function geminiCliStatus(home, env) {
  const login = geminiCliLogin(home, env);
  if (login === 'ready') return { status: 'ready', detail: '설치·로그인됨' };
  if (login === 'ended') return { status: 'ended', detail: GEMINI_ENDED };
  return { status: 'needs-login', detail: 'API 키나 회사 계정으로 로그인해야 해요. 개인 Google 계정 로그인은 끝났어요' };
}

let cache = null; // { exe, at, value }
export function forgetAntigravityProbe() {
  cache = null;
}

export function antigravityStatus(settings = {}) {
  const exe = which(settings.ANTIGRAVITY_CLI_PATH || process.env.ANTIGRAVITY_CLI_PATH || 'agy');
  if (!exe) return Promise.resolve({ status: 'not-installed', detail: '설치되어 있지 않아요' });
  if (cache && cache.exe === exe && Date.now() - cache.at < PROBE_TTL_MS) return cache.value;
  const value = run(exe, ['models'], { timeoutMs: PROBE_TIMEOUT_MS }).then(
    () => ({ status: 'ready', detail: '설치·로그인됨' }),
    (err) =>
      /sign in|log ?in|authenticat/i.test(err.message)
        ? { status: 'needs-login', detail: '설치됨, 로그인이 필요해요' }
        : { status: 'ready', detail: '로그인 상태를 확인하지 못했어요' }, // offline: keep it connected
  );
  cache = { exe, at: Date.now(), value };
  return value;
}
