// Live status of sessions run in other AI tools (Claude Code, Codex, Gemini CLI…)
// and the command that reopens a session in the tool it came from.
//
// The tools don't tell us whether they are running, so the status is read from
// the session file itself:
//   working = the file changed in the last WORKING_MS, or the person's message
//             is the last one and the AI is still on it (tools can run for minutes)
//   waiting = the AI spoke last and the file has been quiet for a bit
//             (the tool is waiting for the person's next message)
//   done    = quiet for longer than WAITING_MS
//   saved   = not a live tool (exported/uploaded files, custom folders)
import fs from 'node:fs';
import path from 'node:path';

export const LIVE_SOURCES = new Set(['claude-code', 'codex', 'gemini-cli', 'copilot-cli', 'opencode', 'pi']);
export const WORKING_MS = 45 * 1000;
export const USER_TURN_MS = 10 * 60 * 1000;
export const WAITING_MS = 30 * 60 * 1000;

export function sessionStatus({ source, lastRole, mtimeMs }, now = Date.now()) {
  if (!LIVE_SOURCES.has(source) || !mtimeMs) return 'saved';
  const age = Math.max(0, now - mtimeMs);
  if (lastRole === 'user') return age < USER_TURN_MS ? 'working' : 'done';
  if (age < WORKING_MS) return 'working';
  if (age < WAITING_MS) return 'waiting';
  return 'done';
}

// One line of what the AI last said, for "내 답 기다림" rows and notifications.
export function waitingLine(messages) {
  const last = [...(messages || [])].reverse().find((m) => m.role === 'assistant');
  if (!last) return '';
  const lines = String(last.content).split('\n').map((l) => l.trim()).filter(Boolean);
  const question = [...lines].reverse().find((l) => /[?？]$/.test(l));
  return (question || lines[lines.length - 1] || '').replace(/\s+/g, ' ').slice(0, 140);
}

const UUID = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
const SAFE_ID = /^[\w.-]{1,128}$/;
const TOOL = { 'claude-code': 'Claude Code', codex: 'Codex', 'gemini-cli': 'Gemini CLI' };

// Single-quote for a POSIX shell.
export const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

// → { tool, command } or null when the tool has no resume command we know of.
// `file` is the session file inside the tool's own folder; `session` its parsed summary.
export function resumeCommand(source, file, session = {}) {
  const base = path.basename(file || '');
  let cmd = null;
  if (source === 'claude-code') {
    const id = base.replace(/\.jsonl$/, '');
    if (SAFE_ID.test(id)) cmd = `claude --resume ${id}`;
  } else if (source === 'codex') {
    const id = base.match(UUID)?.[1];
    cmd = id ? `codex resume ${id}` : 'codex resume';
  } else if (source === 'gemini-cli') {
    const id = String(session.sessionId || '');
    cmd = SAFE_ID.test(id) ? `gemini --resume ${id}` : 'gemini --resume';
  }
  if (!cmd) return null;
  const cwd = typeof session.project === 'string' && path.isAbsolute(session.project) && fs.existsSync(session.project) ? session.project : null;
  return { tool: TOOL[source], command: cwd ? `cd ${shq(cwd)} && ${cmd}` : cmd, cwd };
}

// Opens a new Terminal window running the command (macOS). Elsewhere it
// reports failure so the app shows the command to paste instead.
export async function openInTerminal(command, { platform = process.platform, spawnFn } = {}) {
  if (platform !== 'darwin') return { opened: false, reason: '이 컴퓨터에서는 터미널을 직접 열 수 없어요' };
  const { spawn } = spawnFn ? { spawn: spawnFn } : await import('node:child_process');
  const script = `tell application "Terminal"\nactivate\ndo script ${JSON.stringify(command)}\nend tell`;
  return new Promise((resolve) => {
    const child = spawn('osascript', ['-e', script], { stdio: 'ignore' });
    child.on('error', (e) => resolve({ opened: false, reason: e.message }));
    child.on('close', (code) => resolve(code === 0 ? { opened: true } : { opened: false, reason: `osascript 종료 코드 ${code}` }));
  });
}
