import { safeModelName } from './security.js';
// Participants backed by AI CLIs the user is already logged in to.
// No API key needed: each CLI uses its own login (e.g. Antigravity CLI with a
// personal Google account has a free daily quota, Codex CLI works on
// ChatGPT Free with low limits, Claude Code needs a Pro/Max login).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { accountEnv, accountExe, ACCOUNT_KINDS, parseCodexModels } from './cliAccounts.js';

const TIMEOUT_MS = Number(process.env.LLMCC_CLI_TIMEOUT_MS || 180000);

// Room transcript → one plain-text prompt, since these CLIs take a single prompt.
export function flattenPrompt({ system, messages }) {
  const lines = [];
  if (system) lines.push('[지침]', system, '');
  lines.push('[지금까지의 대화]');
  for (const m of messages) {
    const pics = m.images?.length ? `\n(사진 ${m.images.length}장이 첨부되어 있지만 이 연결 방식으로는 볼 수 없습니다)` : '';
    lines.push((m.role === 'assistant' ? `[나(당신)]: ${m.content}` : m.content) + pics);
  }
  lines.push('', '위 대화에 이어서 당신의 다음 발언 하나만 출력하세요. 파일을 읽거나 수정하거나 명령을 실행하지 말고, 설명이나 이름 접두어 없이 발언 내용만 쓰세요.');
  return lines.join('\n');
}

export function which(bin) {
  if (bin.includes('/')) return fs.existsSync(bin) ? bin : null;
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    const full = path.join(dir, bin);
    try {
      fs.accessSync(full, fs.constants.X_OK);
      return full;
    } catch {
      /* keep looking */
    }
  }
  return null;
}

// Empty scratch dir so a CLI agent never runs inside the user's projects.
function workspace() {
  const dir = path.join(os.tmpdir(), 'llmcc-cli-workspace');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function run(bin, args, { input, timeoutMs = TIMEOUT_MS, signal, env = process.env, withStderr = false, onStdout } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason || new Error('취소됨'));
    const child = spawn(bin, args, { cwd: workspace(), env, stdio: ['pipe', 'pipe', 'pipe'] });
    // Stop pressed or the room's time limit hit: end the CLI process too.
    signal?.addEventListener('abort', () => child.kill('SIGTERM'), { once: true });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error(`${path.basename(bin)} 응답 시간 초과 (${Math.round(timeoutMs / 1000)}초)`));
    }, timeoutMs);
    child.stdout.setEncoding('utf8'); // Korean text can be cut in the middle of a character
    child.stdout.on('data', (d) => {
      out += d;
      onStdout?.(d);
    });
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(new Error(`${bin} 실행 실패: ${e.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(withStderr ? out + err : out);
      else reject(new Error(`${path.basename(bin)} 종료 코드 ${code}: ${(err || out).trim().slice(-500)}`));
    });
    // A CLI that exits before reading its input makes the write fail with EPIPE;
    // the 'close' handler already reports the exit, so don't crash on it.
    child.stdin.on('error', () => {});
    child.stdin.end(input ?? '');
  });
}

function cliProvider({ label, bin, pathKey, defaultModel, models, args, readOutput, stream, free = true, account }) {
  // Account-login CLIs (Claude Code, Codex) are also found in ~/.local/bin, where their installers put them,
  // run without API keys in the environment, and use the model picked in 설정 › AI 연결 by default.
  const resolve = (s) => (account ? accountExe(account, s) : which(s[pathKey] || process.env[pathKey] || bin));
  const env = () => (account ? accountEnv(account) : process.env);
  return {
    label,
    defaultModel,
    free,
    configured: (s) => !!resolve(s),
    async chat(req, s) {
      const exe = resolve(s);
      if (!exe) throw new Error(`${bin} 명령을 찾지 못했습니다. 설치 후 로그인하거나 설정에서 경로를 지정하세요.`);
      const prompt = flattenPrompt(req);
      const model = safeModelName(req.model) || (account ? safeModelName(s[ACCOUNT_KINDS[account].modelKey] || ACCOUNT_KINDS[account].defaultModel) : '');
      // Someone is watching the answer being written (a phone): use the program's streaming output.
      if (req.onText && stream) {
        const { argv, input } = stream.args(prompt, model);
        const reader = stream.reader(req.onText);
        try {
          await run(exe, argv, { input, signal: req.signal, env: env(), onStdout: (d) => reader.push(d) });
        } catch (err) {
          throw reader.error() || err; // the program's own words, instead of its raw JSON log
        }
        return reader.result();
      }
      const { argv, input, outFile } = args(prompt, model);
      const stdout = await run(exe, argv, { input, signal: req.signal, env: env() });
      return readOutput ? readOutput(stdout, outFile) : stdout.trim();
    },
    async listModels(s = {}) {
      if (account === 'codex-cli') {
        const exe = resolve(s);
        if (!exe) return [];
        const out = await run(exe, ['debug', 'models'], { timeoutMs: 15_000, env: env() }).catch(() => '');
        return parseCodexModels(out).map((m) => m.id);
      }
      return models;
    },
  };
}

export const geminiCli = cliProvider({
  label: 'Gemini CLI (API 키 또는 회사 계정)',
  bin: 'gemini',
  pathKey: 'GEMINI_CLI_PATH',
  defaultModel: '',
  models: [],
  // -p runs headless with the given prompt.
  // plan = read-only: the CLI may read and think but never edits files or runs commands.
  args: (prompt, model) => ({ argv: ['--approval-mode', 'plan', ...(model ? ['-m', model] : []), '-p', prompt] }),
});

export const codexCli = cliProvider({
  label: 'Codex CLI (ChatGPT 로그인, Free 포함)',
  bin: 'codex',
  pathKey: 'CODEX_CLI_PATH',
  account: 'codex-cli',
  defaultModel: '',
  models: [],
  args: (prompt, model) => {
    const outFile = path.join(os.tmpdir(), `llmcc-codex-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.txt`);
    return {
      // With no PROMPT argument, codex exec reads the instructions from stdin.
      argv: ['exec', '--skip-git-repo-check', '--sandbox', 'read-only', '--output-last-message', outFile, ...(model ? ['-m', model] : [])],
      input: prompt,
      outFile,
    };
  },
  readOutput: (stdout, outFile) => {
    try {
      const text = fs.readFileSync(outFile, 'utf8').trim();
      fs.rmSync(outFile, { force: true });
      if (text) return text;
    } catch {
      /* fall back to stdout */
    }
    return stdout.trim();
  },
});

// `claude -p --output-format stream-json`: one JSON object per line. Text arrives as
// stream_event/text_delta; the `result` line holds the whole answer or what went wrong.
export function claudeStream(onText) {
  let rest = '';
  let text = '';
  let result = null;
  const line = (l) => {
    let d;
    try {
      d = JSON.parse(l);
    } catch {
      return;
    }
    if (d.type === 'stream_event' && !d.parent_tool_use_id && d.event?.delta?.type === 'text_delta') {
      text += d.event.delta.text;
      onText(text);
    } else if (d.type === 'result') result = d;
  };
  const error = () => (result?.is_error ? new Error(String(result.result || result.subtype || 'Claude Code 오류').slice(0, 500)) : null);
  return {
    push(chunk) {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop();
      lines.forEach(line);
    },
    error() {
      if (rest) line(rest);
      rest = '';
      return error();
    },
    result() {
      const err = this.error();
      if (err) throw err;
      return String(result?.result || text).trim();
    },
  };
}

// Why a subscription AI could not answer, from the program's own message:
// 'login' = signed out, 'limit' = the plan's usage is used up, null = something else.
export function subscriptionProblem(message) {
  const m = String(message || '');
  if (/hit your [\w. ]*limit|usage limit|session limit|weekly limit|out of usage credits|usage credits (?:required|ran out)|credit balance is too low|quota (?:exceeded|exhausted)|한도/i.test(m)) return 'limit';
  if (/not (?:logged|signed) in|login expired|login (?:reached|again)|(?:run|please) \/?login|authentication required|failed to authenticate|oauth (?:token|session)|invalid authentication|your login expired|로그인이 (?:끝|필요)/i.test(m)) return 'login';
  return null;
}

export const claudeCli = cliProvider({
  label: 'Claude Code CLI (Claude Pro/Max 로그인)',
  free: false, // Claude Code is not included in the free Claude plan
  bin: 'claude',
  pathKey: 'CLAUDE_CLI_PATH',
  account: 'claude-cli',
  defaultModel: '',
  models: ['sonnet', 'opus', 'haiku'],
  // -p with the prompt on stdin; text output only; no built-in tools.
  args: (prompt, model) => ({ argv: ['-p', '--output-format', 'text', ...(model ? ['--model', model] : []), '--tools', ''], input: prompt }),
  stream: {
    args: (prompt, model) => ({ argv: ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', ...(model ? ['--model', model] : []), '--tools', ''], input: prompt }),
    reader: claudeStream,
  },
});

// Google Antigravity CLI (agy): Google account login. -p prints one answer
// headless; plan mode + sandbox keep it from editing files or running commands.
export const antigravityCli = cliProvider({
  label: '안티그래비티 CLI (Google 로그인)',
  bin: 'agy',
  pathKey: 'ANTIGRAVITY_CLI_PATH',
  defaultModel: '',
  models: [],
  args: (prompt, model) => ({ argv: ['--mode', 'plan', '--sandbox', '--output-format', 'text', ...(model ? ['--model', model] : []), '-p', prompt] }),
});
