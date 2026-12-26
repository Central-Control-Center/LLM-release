// 스킬 보관함 (Figma v0.3.0 frames 16, 16-1..16-3, 17).
// A skill is one SKILL.md (the open Agent Skills format: YAML front matter with
// `name` and `description`, then the instructions). The app keeps its own copy and
// decides which AIs get it:
//   - every AI that has it on sees only "name: description" in its system prompt;
//   - when a question needs one, the AI answers with "스킬 읽기: <name>" and the
//     engine calls it again with the body attached (src/rooms.js agentTurn);
//   - copy & paste AIs (Pickle, Muse…) can't ask back, so they get the body itself;
//   - Claude Code / Codex / Gemini CLI also get the skill installed in their own
//     skills folder, so it works when the person uses those tools directly.
// Skills stay on this device (not synced), like the notify and work settings.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { newId } from './store.js';

export const NAME_MAX = 64;
export const DESC_MAX = 300;
export const BODY_MAX = 20000;
// Body text attached to one call: keeps a big skill from crowding out the chat.
export const BODY_SEND_MAX = 12000;
export const MANUAL_SEND_MAX = 4000;

// Who a skill can be given to. Order = order on the detail screen (16-2).
export const TARGETS = [
  { id: 'claude-cli', label: 'Claude Code', how: '내 컴퓨터의 스킬 폴더에 설치해요', dir: ['.claude', 'skills'] },
  { id: 'codex-cli', label: 'Codex CLI', how: '내 컴퓨터의 스킬 폴더에 설치해요', dir: ['.codex', 'skills'] },
  { id: 'gemini-cli', label: 'Gemini CLI', how: '내 컴퓨터의 스킬 폴더에 설치해요', dir: ['.gemini', 'skills'] },
  { id: 'api', label: '키로 연결한 AI (Gemini API, Groq, 엑사원…)', how: '앱이 질문에 붙여 보내요' },
  { id: 'pickle', label: '피클', how: '복사 카드에 본문을 같이 넣어요' },
  { id: 'muse', label: '뮤즈', how: '복사 카드에 본문을 같이 넣어요' },
  { id: 'duet', label: 'Claude Duet', how: '복사 카드에 본문을 같이 넣어요' },
  { id: 'manual', label: '그 밖의 복사·붙여넣기 AI', how: '복사 카드에 본문을 같이 넣어요' },
];
const TARGET_IDS = new Set(TARGETS.map((t) => t.id));

// Room participant → target id.
export function targetOf(p) {
  if (p.provider === 'manual') {
    const n = String(p.name || '');
    if (/pickle|피클/i.test(n)) return 'pickle';
    if (/muse|뮤즈/i.test(n)) return 'muse';
    if (/duet|듀엣/i.test(n)) return 'duet';
    return 'manual';
  }
  if (['claude-cli', 'codex-cli', 'gemini-cli'].includes(p.provider)) return p.provider;
  return 'api';
}

// ---- SKILL.md ------------------------------------------------------------
export function parseSkillMd(text) {
  const src = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const fm = src.match(/^---\n([\s\S]*?)\n---\n?/);
  const meta = {};
  if (fm) {
    for (const line of fm[1].split('\n')) {
      const kv = line.match(/^([\w-]+):\s*(.*)$/);
      if (kv) meta[kv[1]] = kv[2].replace(/^(['"])(.*)\1$/, '$2').trim();
    }
  }
  const body = (fm ? src.slice(fm[0].length) : src).trim();
  return { name: meta.name || '', description: meta.description || '', body };
}

export function toSkillMd(s) {
  const q = (v) => (/[:#\n'"]/.test(v) ? JSON.stringify(v) : v);
  return `---\nname: ${q(s.name)}\ndescription: ${q(s.description)}\n---\n\n${s.body}\n`;
}

// Folder-safe name: "피클 결과 검토표" → "피클-결과-검토표".
export const slug = (name) =>
  String(name).trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, NAME_MAX) || 'skill';

const SCRIPT_RE = /\.(py|sh|bash|zsh|js|mjs|cjs|ts|rb|pl|ps1|bat|cmd|exe|bin)$/i;

function clean(input) {
  const name = String(input.name || '').trim().slice(0, NAME_MAX);
  const description = String(input.description || '').replace(/\s+/g, ' ').trim().slice(0, DESC_MAX);
  const body = String(input.body || '').trim().slice(0, BODY_MAX);
  if (!name) throw new Error('스킬 이름을 적어 주세요');
  if (!description) throw new Error('언제 쓰는 스킬인지 한 줄 설명을 적어 주세요');
  if (!body) throw new Error('지침 본문이 비어 있어요');
  return { name, description, body };
}

// on    = at least one AI has it on
// off   = nobody has it on
// check = it came with scripts and the person hasn't looked at it yet: no AI gets it
export function skillState(s) {
  if (s.hasScripts && !s.reviewed) return 'check';
  return Object.values(s.targets || {}).some(Boolean) ? 'on' : 'off';
}

// ---- the library -----------------------------------------------------------
export class SkillStore {
  constructor(file, { home = os.homedir() } = {}) {
    this.file = file;
    this.home = home;
  }

  _read() {
    try {
      const d = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return Array.isArray(d.skills) ? d.skills : [];
    } catch {
      return [];
    }
  }
  _write(skills) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ skills }, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  list() {
    return this._read().map((s) => ({ ...s, state: skillState(s) }));
  }
  get(id) {
    const s = this._read().find((x) => x.id === id);
    return s ? { ...s, state: skillState(s) } : null;
  }

  // input: { name, description, body, source: { kind: 'local'|'github'|'manual'|'pack', ref }, hasScripts }
  // Comes in off: nobody gets a skill until the person picks who (16-1).
  add(input) {
    const fields = clean(input);
    const skills = this._read();
    const same = skills.find((s) => s.name === fields.name && s.source?.ref && s.source.ref === input.source?.ref);
    const now = new Date().toISOString();
    if (same) {
      Object.assign(same, fields, { hasScripts: !!input.hasScripts, updatedAt: now });
      if (same.hasScripts) same.reviewed = false;
      this._syncInstalls(same);
      this._write(skills);
      return { ...same, state: skillState(same) };
    }
    const s = {
      id: newId('sk_'),
      ...fields,
      source: { kind: input.source?.kind || 'manual', ref: String(input.source?.ref || '').slice(0, 500) },
      hasScripts: !!input.hasScripts,
      reviewed: false,
      targets: {},
      installed: {},
      importedAt: now,
      updatedAt: now,
    };
    skills.push(s);
    this._write(skills);
    return { ...s, state: skillState(s) };
  }

  // patch: { name?, description?, body?, targets?: { id: bool }, reviewed? }
  update(id, patch) {
    const skills = this._read();
    const s = skills.find((x) => x.id === id);
    if (!s) return null;
    if (patch.name !== undefined || patch.description !== undefined || patch.body !== undefined) {
      Object.assign(s, clean({ name: patch.name ?? s.name, description: patch.description ?? s.description, body: patch.body ?? s.body }));
    }
    if (patch.reviewed === true) s.reviewed = true;
    if (patch.targets && typeof patch.targets === 'object') {
      if (s.hasScripts && !s.reviewed && Object.values(patch.targets).some(Boolean)) {
        throw new Error('스크립트가 든 스킬이에요. 지침을 먼저 읽어 보고 "확인했어요"를 눌러 주세요');
      }
      for (const [k, v] of Object.entries(patch.targets)) if (TARGET_IDS.has(k)) s.targets[k] = !!v;
    }
    s.updatedAt = new Date().toISOString();
    this._syncInstalls(s);
    this._write(skills);
    return { ...s, state: skillState(s) };
  }

  remove(id) {
    const skills = this._read();
    const s = skills.find((x) => x.id === id);
    if (!s) return false;
    s.targets = {};
    this._syncInstalls(s);
    this._write(skills.filter((x) => x.id !== id));
    return true;
  }

  // ---- CLI skill folders ----
  // We only ever touch folders we created (marked with MARKER). A folder of the same
  // name the person made themselves is left alone and reported as theirs.
  _syncInstalls(s) {
    s.installed = s.installed || {};
    for (const t of TARGETS.filter((x) => x.dir)) {
      const dir = path.join(this.home, ...t.dir, slug(s.name));
      const ours = fs.existsSync(path.join(dir, MARKER));
      try {
        if (s.targets?.[t.id] && skillState(s) === 'on') {
          if (fs.existsSync(dir) && !ours) {
            s.installed[t.id] = 'theirs';
            continue;
          }
          fs.mkdirSync(dir, { recursive: true });
          fs.writeFileSync(path.join(dir, 'SKILL.md'), toSkillMd(s));
          fs.writeFileSync(path.join(dir, MARKER), `LLM Control Center가 설치했어요. 앱에서 끄면 이 폴더를 지워요.\nskill=${s.id}\n`);
          s.installed[t.id] = dir;
        } else {
          if (ours) fs.rmSync(dir, { recursive: true, force: true });
          delete s.installed[t.id];
        }
      } catch (err) {
        s.installed[t.id] = `error: ${err.message}`;
      }
    }
  }

  // Skills this AI gets in this room. room.skills = { skillId: bool } overrides the library.
  activeFor(room, agent) {
    const t = targetOf(agent);
    return this.list().filter((s) => {
      if (s.state === 'check') return false;
      const o = room?.skills?.[s.id];
      return typeof o === 'boolean' ? o : !!s.targets?.[t];
    });
  }

  // ---- finding skills to import (16-1) ----
  // The four folders AI tools read skills from. Folders we installed are skipped.
  scanLocal() {
    const roots = [
      ['Claude Code', ['.claude', 'skills']],
      ['Codex', ['.codex', 'skills']],
      ['Gemini CLI', ['.gemini', 'skills']],
      ['공용', ['.agents', 'skills']],
    ];
    const found = [];
    for (const [tool, parts] of roots) {
      const root = path.join(this.home, ...parts);
      let names = [];
      try {
        names = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
      } catch {
        continue;
      }
      for (const n of names) {
        const dir = path.join(root, n);
        if (fs.existsSync(path.join(dir, MARKER))) continue;
        const file = path.join(dir, 'SKILL.md');
        if (!fs.existsSync(file)) continue;
        const parsed = parseSkillMd(fs.readFileSync(file, 'utf8').slice(0, BODY_MAX + 2000));
        found.push({
          name: parsed.name || n,
          description: parsed.description,
          body: parsed.body,
          hasScripts: hasScriptsIn(dir),
          source: { kind: 'local', ref: `${tool} · ~/${[...parts, n].join('/')}` },
        });
      }
    }
    return found;
  }
}

export const MARKER = '.llmcc-managed';

function hasScriptsIn(dir, depth = 0) {
  if (depth > 3) return false;
  let ents = [];
  try {
    ents = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return false;
  }
  return ents.some((e) => (e.isDirectory() ? hasScriptsIn(path.join(dir, e.name), depth + 1) : SCRIPT_RE.test(e.name)));
}

// ---- GitHub (16-1 "GitHub 주소") --------------------------------------------
// https://github.com/owner/repo[/tree/branch/sub/path] → every SKILL.md under it.
export function parseGithubUrl(url) {
  const m = String(url || '').trim().match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/(?:tree|blob)\/([^/]+)(?:\/(.*?))?)?\/?$/i);
  if (!m) return null;
  return { owner: m[1], repo: m[2], branch: m[3] || '', dir: (m[4] || '').replace(/\/?SKILL\.md$/i, '').replace(/\/$/, '') };
}

export async function findGithubSkills(url, { fetchImpl = fetch, limit = 40 } = {}) {
  const g = parseGithubUrl(url);
  if (!g) throw new Error('github.com/주인/저장소 형식의 주소를 넣어 주세요');
  const get = async (u, json = true) => {
    const res = await fetchImpl(u, { headers: { accept: json ? 'application/vnd.github+json' : 'text/plain', 'user-agent': 'llm-control-center' } });
    if (res.status === 404) throw new Error('저장소를 찾지 못했어요. 공개 저장소인지 확인해 주세요');
    if (res.status === 403 || res.status === 429) throw new Error('GitHub가 잠시 요청을 막았어요. 몇 분 뒤 다시 해 주세요');
    if (!res.ok) throw new Error(`GitHub 응답 ${res.status}`);
    return json ? res.json() : res.text();
  };
  const branch = g.branch || (await get(`https://api.github.com/repos/${g.owner}/${g.repo}`)).default_branch || 'main';
  const tree = await get(`https://api.github.com/repos/${g.owner}/${g.repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
  const files = (tree.tree || []).filter((f) => f.type === 'blob').map((f) => f.path);
  const under = (p) => !g.dir || p === g.dir || p.startsWith(g.dir + '/');
  const skillFiles = files.filter((p) => /(^|\/)SKILL\.md$/.test(p) && under(p));
  const total = skillFiles.length;
  const out = [];
  for (let i = 0; i < Math.min(total, limit); i += 8) {
    const batch = skillFiles.slice(i, Math.min(i + 8, limit));
    const texts = await Promise.all(
      batch.map((p) => get(`https://raw.githubusercontent.com/${g.owner}/${g.repo}/${encodeURIComponent(branch)}/${p.split('/').map(encodeURIComponent).join('/')}`, false).catch(() => null)),
    );
    batch.forEach((p, k) => {
      if (texts[k] == null) return;
      const dir = p.replace(/\/?SKILL\.md$/, '');
      const parsed = parseSkillMd(texts[k]);
      out.push({
        name: parsed.name || dir.split('/').pop() || g.repo,
        description: parsed.description,
        body: parsed.body.slice(0, BODY_MAX),
        hasScripts: files.some((f) => f !== p && (dir ? f.startsWith(dir + '/') : !f.includes('/')) && SCRIPT_RE.test(f)),
        source: { kind: 'github', ref: `${g.owner}/${g.repo}${dir ? '/' + dir : ''}` },
      });
    });
  }
  return { total, skills: out };
}

// ---- starter packs (16-3) ----------------------------------------------------
// Bundled skills the app wrote itself, for the copy & paste AIs.
const BUNDLED = {
  '일정 정리 규칙': {
    description: '일정·약속·할 일을 정리할 때 날짜와 시간대를 빠뜨리지 않고 항목 수를 맞춰요',
    body: [
      '일정이나 할 일을 정리할 때 이 순서를 지키세요.',
      '1. 요청에 나온 항목을 먼저 번호를 붙여 모두 적고, 개수를 셉니다.',
      '2. 항목마다 날짜(요일 포함), 시작·끝 시간, 시간대(예: 한국 시간)를 적습니다. 모르면 "확인 필요"라고 씁니다.',
      '3. 금액·인원·시간 같은 숫자는 계산을 한 줄로 보여 주고 다시 계산해 확인합니다.',
      '4. 마지막 줄에 "요청 항목 N개 중 N개 정리"처럼 개수를 맞춰 확인합니다. 빠진 게 있으면 무엇인지 적습니다.',
      '5. 결제·예약·메시지 보내기는 하지 말고, 할 일로만 적습니다.',
    ].join('\n'),
  },
  '피클 결과 검토표': {
    description: '피클 같은 AI가 정리한 일정·할 일 결과를 원래 요청과 하나씩 대조해 검토해요',
    body: [
      '다른 AI가 정리한 결과를 검토할 때 이 표를 채우세요.',
      '| 원래 요청 항목 | 결과에 있음? | 날짜·시간 맞음? | 숫자 맞음? | 고칠 점 |',
      '요청의 모든 항목을 한 줄씩 넣습니다. 결과에만 있고 요청에 없는 항목도 따로 적습니다.',
      '숫자는 직접 다시 계산합니다. 날짜는 요일까지 맞는지 봅니다.',
      '표 아래에 "통과" 또는 "수정 필요" 중 하나로 판정하고, 수정이 필요하면 고친 최종본을 씁니다.',
    ].join('\n'),
  },
};

export const PACKS = [
  { id: 'dev', title: '개발 묶음', desc: '기획, 테스트, 디버깅, 리뷰, 끝내기 전 확인', from: 'superpowers, agent-skills',
    items: [['obra/superpowers', 'skills/brainstorming'], ['obra/superpowers', 'skills/systematic-debugging'], ['obra/superpowers', 'skills/verification-before-completion'], ['addyosmani/agent-skills', 'skills/test-driven-development'], ['addyosmani/agent-skills', 'skills/code-review-and-quality']] },
  { id: 'docs', title: '문서 묶음', desc: 'Word, PDF, 엑셀, 발표 자료', from: 'anthropics/skills (스크립트 포함)',
    items: [['anthropics/skills', 'skills/docx'], ['anthropics/skills', 'skills/pdf'], ['anthropics/skills', 'skills/xlsx'], ['anthropics/skills', 'skills/pptx']] },
  { id: 'research', title: '조사 묶음', desc: '공식 문서로 확인하고 출처 달기, 확신하기 전에 다시 의심하기', from: 'agent-skills',
    items: [['addyosmani/agent-skills', 'skills/source-driven-development'], ['addyosmani/agent-skills', 'skills/doubt-driven-development']] },
  { id: 'korean', title: '한국어', desc: '번역투 없는 자연스러운 한국어', from: 'K-Humanizer',
    items: [['evergreentree97/K-Humanizer', 'skills/k-humanizer']] },
  { id: 'assistants', title: '피클·뮤즈 기본', desc: '일정 정리 규칙, 피클 결과 검토표', from: '이 앱이 미리 써 둔 스킬', bundled: Object.keys(BUNDLED) },
];

export async function packSkills(packId, { fetchImpl = fetch } = {}) {
  const pack = PACKS.find((p) => p.id === packId);
  if (!pack) throw new Error('없는 묶음이에요');
  if (pack.bundled) return pack.bundled.map((name) => ({ name, ...BUNDLED[name], source: { kind: 'pack', ref: '이 앱이 미리 써 둔 스킬' } }));
  const out = [];
  for (const [repo, dir] of pack.items) {
    try {
      const { skills } = await findGithubSkills(`https://github.com/${repo}/tree/main/${dir}`, { fetchImpl, limit: 1 });
      out.push(...skills);
    } catch {
      /* one missing skill doesn't stop the rest */
    }
  }
  if (!out.length) throw new Error('GitHub에서 묶음을 받지 못했어요. 인터넷 연결을 확인해 주세요');
  return out;
}

// ---- what the AI gets --------------------------------------------------------
export function skillsPrompt(skills, { manual = false } = {}) {
  if (!skills.length) return '';
  if (manual) {
    // Copy & paste AIs can't ask for a body, so the bodies go along, capped.
    let left = MANUAL_SEND_MAX;
    const parts = [];
    for (const s of skills) {
      if (left <= 0) break;
      const body = s.body.slice(0, left);
      left -= body.length;
      parts.push(`[스킬: ${s.name}] ${s.description}\n${body}`);
    }
    return `이 방에서 쓸 스킬 (필요한 것만 따르세요):\n\n${parts.join('\n\n')}`;
  }
  return [
    '쓸 수 있는 스킬 (사용자가 골라 둔 지침 묶음):',
    ...skills.map((s) => `- ${s.name}: ${s.description}`),
    '지금 질문에 꼭 맞는 스킬이 있으면, 답하기 전에 첫 줄에 "스킬 읽기: 스킬이름" 한 줄만 쓰고 멈추세요. 그러면 그 스킬의 지침을 보내 드려요. 맞는 스킬이 없으면 이 말은 하지 말고 바로 답하세요.',
  ].join('\n');
}

// "스킬 읽기: systematic-debugging" → the skill, if the reply is asking for one.
export function requestedSkill(text, skills) {
  const m = String(text || '').trim().match(/^\[?\s*스킬\s*읽기\s*[:：]\s*([^\n\]]+?)\s*\]?\s*(?:\n|$)/);
  if (!m) return null;
  const want = m[1].replace(/^["'`]|["'`]$/g, '').trim().toLowerCase();
  return skills.find((s) => s.name.toLowerCase() === want) || skills.find((s) => slug(s.name) === slug(want)) || null;
}

export function skillBodyPrompt(s) {
  return `스킬 "${s.name}"의 지침이에요. 이 지침을 따라 지금 질문에 답하세요. "스킬 읽기"라는 말은 다시 쓰지 마세요.\n\n${s.body.slice(0, BODY_SEND_MAX)}`;
}
