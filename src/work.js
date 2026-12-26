// 실제 작업 모드: AIs may change files, but only inside folders the person
// allowed, and only after the person approves each change in the room.
//
// Off by default. AIs never touch the disk themselves: they put the full new
// content of each file in their answer (<<<EDIT path="...">>> … <<<END>>>),
// the server turns that into an approval request, and only "approve" writes
// the files. Every applied change keeps the old content so it can be reverted.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { newId } from './store.js';

export const WORK_DEFAULTS = { enabled: false, folders: [], allowCommands: false };
export const MAX_FILES = 20;
export const MAX_FILE_BYTES = 512 * 1024;
const SKIP_DIRS = new Set(['.git', 'node_modules', '.next', 'dist', 'build', '.venv', 'venv', '__pycache__', '.DS_Store']);
const SYSTEM_DIRS = ['/System', '/usr', '/bin', '/sbin', '/etc', '/Library', '/private', '/var', '/opt', '/Applications', '/dev', '/proc'];

export function workPrefs(settings) {
  const w = settings?.WORK || {};
  return {
    enabled: w.enabled === true,
    allowCommands: false, // shown in settings, not supported yet
    folders: (Array.isArray(w.folders) ? w.folders : []).filter((f) => f && typeof f.path === 'string').map((f) => ({ path: f.path, write: f.write !== false, addedAt: f.addedAt || null })),
  };
}

const realInside = (file, root) => {
  const rel = path.relative(root, file);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

// A folder the person wants to allow → its real path, or an Error explaining why not.
export function checkFolder(input, { home = os.homedir() } = {}) {
  let p = String(input || '').trim().replace(/^~(?=$|\/)/, home);
  if (!p || !path.isAbsolute(p)) throw new Error('폴더 전체 경로를 적어 주세요 (예: ~/dev/my-app)');
  let real;
  try {
    real = fs.realpathSync(p);
  } catch {
    throw new Error('그 폴더를 찾지 못했어요');
  }
  if (!fs.statSync(real).isDirectory()) throw new Error('폴더가 아니에요');
  const homeReal = (() => {
    try {
      return fs.realpathSync(home);
    } catch {
      return home;
    }
  })();
  if (real === path.parse(real).root || real === homeReal) throw new Error('컴퓨터 전체나 홈 폴더 전체는 허락할 수 없어요. 작업할 폴더 하나를 골라 주세요');
  if (SYSTEM_DIRS.some((d) => real === d || real.startsWith(d + path.sep)) && !real.startsWith(homeReal + path.sep)) {
    throw new Error('시스템 폴더는 허락할 수 없어요');
  }
  return real;
}

// The allowed folder entry for `folder` (exact real path), or null.
export function allowedFolder(prefs, folder) {
  if (!prefs.enabled || !folder) return null;
  return prefs.folders.find((f) => f.path === folder) || null;
}

// Relative path inside `root` → absolute path, refusing anything that leaves the
// folder (.., absolute paths, symlinks pointing outside).
export function resolveInside(root, rel) {
  const r = String(rel || '').trim().replace(/\\/g, '/');
  if (!r || r.startsWith('/') || r.split('/').some((s) => s === '..') || /^[a-zA-Z]:/.test(r) || r.includes('\0')) {
    throw new Error(`폴더 밖 경로라서 막았어요: ${r || '(빈 경로)'}`);
  }
  const full = path.resolve(root, r);
  if (!realInside(full, root) || full === root) throw new Error(`폴더 밖 경로라서 막았어요: ${r}`);
  if (r.split('/').includes('.git')) throw new Error('.git 안은 고칠 수 없어요');
  // The nearest existing ancestor (or the file itself) must really be inside.
  let probe = full;
  while (!fs.existsSync(probe)) probe = path.dirname(probe);
  if (!realInside(fs.realpathSync(probe), root)) throw new Error(`폴더 밖을 가리키는 링크라서 막았어요: ${r}`);
  return full;
}

// AI answer → { clean, files: [{ path, content }] }
const EDIT_RE = /<<<EDIT\s+path="([^"\n]{1,300})">>>\r?\n([\s\S]*?)\r?\n?<<<END>>>/g;
export function parseEdits(text) {
  const files = [];
  const clean = String(text || '')
    .replace(EDIT_RE, (_, p, content) => {
      files.push({ path: p.trim(), content });
      return '';
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { clean, files };
}

// Lines added / removed, counted as a multiset difference (good enough for a summary).
export function lineDelta(before, after) {
  const count = (s) => {
    const m = new Map();
    if (s == null || s === '') return m;
    for (const l of String(s).replace(/\r?\n$/, '').split('\n')) m.set(l, (m.get(l) || 0) + 1);
    return m;
  };
  const a = count(before);
  const b = count(after);
  let added = 0;
  let removed = 0;
  for (const [l, n] of b) added += Math.max(0, n - (a.get(l) || 0));
  for (const [l, n] of a) removed += Math.max(0, n - (b.get(l) || 0));
  return { added, removed };
}

// The changed lines with a little around them, in order: [{ k: '+' | '-' | ' ' | '…', s }].
export function diffLines(before, after, { around = 2 } = {}) {
  const split = (s) => (s == null || s === '' ? [] : String(s).replace(/\r?\n$/, '').split('\n'));
  const a = split(before);
  const b = split(after);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const x = a.slice(head, a.length - tail);
  const y = b.slice(head, b.length - tail);
  const mid = [];
  if (x.length * y.length > 4e6) {
    // Too big to line up: all of the old part, then all of the new one.
    for (const s of x) mid.push({ k: '-', s });
    for (const s of y) mid.push({ k: '+', s });
  } else {
    // Longest common subsequence, from the end.
    const w = y.length + 1;
    const len = new Uint32Array((x.length + 1) * w);
    for (let i = x.length - 1; i >= 0; i--) {
      for (let j = y.length - 1; j >= 0; j--) len[i * w + j] = x[i] === y[j] ? len[(i + 1) * w + j + 1] + 1 : Math.max(len[(i + 1) * w + j], len[i * w + j + 1]);
    }
    let i = 0;
    let j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) {
        mid.push({ k: ' ', s: x[i++] });
        j++;
      } else if (i < x.length && (j === y.length || len[(i + 1) * w + j] >= len[i * w + j + 1])) mid.push({ k: '-', s: x[i++] });
      else mid.push({ k: '+', s: y[j++] });
    }
  }
  const all = [...a.slice(0, head).map((s) => ({ k: ' ', s })), ...mid, ...a.slice(a.length - tail).map((s) => ({ k: ' ', s }))];
  const keep = new Uint8Array(all.length);
  all.forEach((l, n) => {
    if (l.k !== ' ') for (let i = Math.max(0, n - around); i <= Math.min(all.length - 1, n + around); i++) keep[i] = 1;
  });
  const out = [];
  let gap = false;
  all.forEach((l, n) => {
    if (keep[n]) {
      if (gap && out.length) out.push({ k: '…', s: '' });
      gap = false;
      out.push(l);
    } else gap = true;
  });
  return out;
}

const readOrNull = (file) => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};

// File list + a few file contents, so an AI can propose changes without tools.
export function folderContext(root, { mention = '', maxEntries = 150, maxFiles = 5, maxBytes = 20000 } = {}) {
  const entries = [];
  const visit = (dir, depth) => {
    if (entries.length >= maxEntries || depth > 4) return;
    let list;
    try {
      list = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of list.sort((x, y) => x.name.localeCompare(y.name))) {
      if (entries.length >= maxEntries) return;
      if (SKIP_DIRS.has(e.name) || (e.name.startsWith('.') && e.name !== '.gitignore')) continue;
      const full = path.join(dir, e.name);
      const rel = path.relative(root, full);
      if (e.isDirectory()) {
        entries.push(rel + '/');
        visit(full, depth + 1);
      } else if (e.isFile()) entries.push(rel);
    }
  };
  visit(root, 0);
  // Files the person named in their message (by path or file name) are attached.
  const named = entries.filter((e) => !e.endsWith('/') && (mention.includes(e) || mention.includes(path.basename(e)))).slice(0, maxFiles);
  const files = named
    .map((rel) => ({ rel, text: readOrNull(path.join(root, rel)) }))
    .filter((f) => f.text != null && f.text.length <= maxBytes && !f.text.includes('\0'));
  return { entries, files };
}

export function workInstructions(folder, ctx) {
  return [
    `[실제 작업 모드] 사용자가 허락한 폴더 "${folder}" 안의 파일을 고칠 수 있어요.`,
    '파일을 고치거나 새로 만들려면 답의 끝에 파일마다 아래 형식으로 "파일 전체의 새 내용"을 쓰세요. 경로는 폴더 기준 상대 경로예요.',
    '<<<EDIT path="src/예시.js">>>',
    '(파일 전체 내용)',
    '<<<END>>>',
    '사용자가 허락해야만 실제로 바뀌어요. 폴더 밖 경로, 지우기, 명령 실행은 할 수 없어요. 고칠 필요가 없으면 이 형식을 쓰지 마세요.',
    '',
    '폴더의 파일 목록:',
    ...ctx.entries.map((e) => `- ${e}`),
    ...ctx.files.flatMap((f) => ['', `--- ${f.rel} (지금 내용) ---`, f.text, '--- 끝 ---']),
  ].join('\n');
}

// Approval requests, kept on this computer only (they hold file contents).
export class EditStore {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  _file(id) {
    if (!/^e_[0-9a-f]{12}$/.test(id)) return null;
    return path.join(this.dir, id + '.json');
  }
  get(id) {
    const f = this._file(id);
    if (!f) return null;
    try {
      return JSON.parse(fs.readFileSync(f, 'utf8'));
    } catch {
      return null;
    }
  }
  _save(e) {
    e.updatedAt = new Date().toISOString();
    const f = this._file(e.id);
    fs.writeFileSync(f + '.tmp', JSON.stringify(e), { mode: 0o600 });
    fs.renameSync(f + '.tmp', f);
    return e;
  }
  list({ roomId, state } = {}) {
    let all;
    try {
      all = fs.readdirSync(this.dir).filter((f) => /^e_[0-9a-f]{12}\.json$/.test(f));
    } catch {
      all = [];
    }
    return all
      .map((f) => this.get(f.slice(0, -5)))
      .filter((e) => e && (!roomId || e.roomId === roomId) && (!state || e.state === state))
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }

  // files: [{ path, content }] proposed by `agent` for `folder` (an allowed folder entry).
  create({ roomId, roomTitle, agent, folder, files, messageId }) {
    if (!folder?.write) throw new Error('이 폴더는 읽기만 허락돼 있어요');
    if (!files.length) throw new Error('고칠 파일이 없어요');
    if (files.length > MAX_FILES) throw new Error(`한 번에 파일 ${MAX_FILES}개까지만 고칠 수 있어요`);
    const seen = new Set();
    const out = [];
    for (const f of files) {
      const full = resolveInside(folder.path, f.path);
      const rel = path.relative(folder.path, full);
      if (seen.has(rel)) continue;
      seen.add(rel);
      if (Buffer.byteLength(f.content) > MAX_FILE_BYTES) throw new Error(`${rel}: 파일이 너무 커요`);
      const before = readOrNull(full);
      if (before === f.content) continue; // no change
      out.push({ path: rel, before, after: f.content, ...lineDelta(before, f.content) });
    }
    if (!out.length) return null;
    return this._save({
      id: newId('e_'),
      roomId,
      roomTitle,
      agent: { id: agent.id, name: agent.name },
      folder: folder.path,
      messageId: messageId || null,
      files: out,
      state: 'pending',
      createdAt: new Date().toISOString(),
    });
  }

  // decision: approve | reject | revert. allowed: the current allowed-folder entry (or null).
  // by: { id, name } of the phone that answered, or null for this computer.
  decide(id, decision, allowed, by = null) {
    const e = this.get(id);
    if (!e) throw Object.assign(new Error('허락 요청을 찾지 못했어요'), { status: 404 });
    if (decision === 'reject') {
      if (e.state !== 'pending') throw new Error('이미 처리한 요청이에요');
      e.state = 'rejected';
      e.by = by;
      return this._save(e);
    }
    if (decision === 'approve') {
      if (e.state !== 'pending') throw new Error('이미 처리한 요청이에요');
      if (!allowed?.write) throw new Error('이 폴더는 이제 허락돼 있지 않아요. 설정 > 실제 작업 모드에서 다시 허락해 주세요');
      const targets = e.files.map((f) => ({ f, full: resolveInside(e.folder, f.path) }));
      const changed = targets.filter(({ f, full }) => readOrNull(full) !== f.before).map(({ f }) => f.path);
      if (changed.length) {
        e.state = 'conflict';
        e.conflict = changed;
        this._save(e);
        throw new Error(`요청 뒤에 바뀐 파일이 있어서 적용하지 않았어요: ${changed.join(', ')}`);
      }
      for (const { f, full } of targets) {
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, f.after);
      }
      e.state = 'applied';
      e.by = by;
      e.appliedAt = new Date().toISOString();
      return this._save(e);
    }
    if (decision === 'revert') {
      if (e.state !== 'applied') throw new Error('적용한 요청만 되돌릴 수 있어요');
      const targets = e.files.map((f) => ({ f, full: resolveInside(e.folder, f.path) }));
      const changed = targets.filter(({ f, full }) => readOrNull(full) !== f.after).map(({ f }) => f.path);
      if (changed.length) throw new Error(`그 뒤에 다시 바뀐 파일이 있어서 되돌리지 않았어요: ${changed.join(', ')}`);
      for (const { f, full } of targets) {
        if (f.before == null) fs.rmSync(full, { force: true });
        else fs.writeFileSync(full, f.before);
      }
      e.state = 'reverted';
      e.by = by;
      e.revertedAt = new Date().toISOString();
      return this._save(e);
    }
    throw new Error('decision은 approve, reject, revert 중 하나예요');
  }
}

// What a request changes, small enough to show and to send: at most `max` lines in all.
export function editDiff(e, max = 400) {
  let left = max;
  return e.files.map((f) => {
    const all = diffLines(f.before, f.after);
    const lines = all.slice(0, left).map((l) => ({ ...l, s: l.s.slice(0, 400) }));
    left -= lines.length;
    return { path: f.path, created: f.before == null, added: f.added, removed: f.removed, lines, more: all.length - lines.length };
  });
}

// Summary without file contents (for lists, the inbox and the phone).
export function editSummary(e) {
  if (!e) return null;
  const { files, ...meta } = e;
  return { ...meta, files: files.map(({ path: p, added, removed, before }) => ({ path: p, added, removed, created: before == null })) };
}
