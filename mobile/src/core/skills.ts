// 스킬 보관함 on the phone (Figma v0.3.0 M10, M10-1..M10-3, M08-2).
// Same SKILL.md format and prompt wording as the Mac app (src/skills.js). The phone
// keeps its own library (skills stay on each device, like on the Mac). The only AIs
// the phone runs itself are the ones connected with a key, so there is one target:
// "api" (키로 연결한 AI). Room overrides (room.skills = { skillId: bool }) sync with the room.
import type { KV, Participant, Room } from './types.ts';
import { newId } from './ids.ts';

export const NAME_MAX = 64;
export const DESC_MAX = 300;
export const BODY_MAX = 20000;
export const BODY_SEND_MAX = 12000;

export type SkillSource = { kind: 'github' | 'manual' | 'pack'; ref: string };
export type Skill = {
  id: string;
  name: string;
  description: string;
  body: string;
  source: SkillSource;
  hasScripts: boolean;
  reviewed: boolean;
  targets: { api?: boolean };
  importedAt: string;
  updatedAt: string;
};
export type SkillState = 'on' | 'off' | 'check';
export type FoundSkill = { name: string; description: string; body: string; hasScripts?: boolean; source: SkillSource };

const SCRIPT_RE = /\.(py|sh|bash|zsh|js|mjs|cjs|ts|rb|pl|ps1|bat|cmd|exe|bin)$/i;

export function parseSkillMd(text: string) {
  const src = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const fm = src.match(/^---\n([\s\S]*?)\n---\n?/);
  const meta: Record<string, string> = {};
  if (fm) {
    for (const line of fm[1].split('\n')) {
      const kv = line.match(/^([\w-]+):\s*(.*)$/);
      if (kv) meta[kv[1]] = kv[2].replace(/^(['"])(.*)\1$/, '$2').trim();
    }
  }
  const body = (fm ? src.slice(fm[0].length) : src).trim();
  return { name: meta.name || '', description: meta.description || '', body };
}

export function toSkillMd(s: { name: string; description: string; body: string }) {
  const q = (v: string) => (/[:#\n'"]/.test(v) ? JSON.stringify(v) : v);
  return `---\nname: ${q(s.name)}\ndescription: ${q(s.description)}\n---\n\n${s.body}\n`;
}

export const slug = (name: string) =>
  String(name).trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, NAME_MAX) || 'skill';

function clean(input: Partial<FoundSkill>) {
  const name = String(input.name || '').trim().slice(0, NAME_MAX);
  const description = String(input.description || '').replace(/\s+/g, ' ').trim().slice(0, DESC_MAX);
  const body = String(input.body || '').trim().slice(0, BODY_MAX);
  if (!name) throw new Error('스킬 이름을 적어 주세요');
  if (!description) throw new Error('언제 쓰는 스킬인지 한 줄 설명을 적어 주세요');
  if (!body) throw new Error('지침 본문이 비어 있어요');
  return { name, description, body };
}

// on = the phone's AIs get it, off = nobody, check = came with scripts and not looked at yet.
export function skillState(s: Skill): SkillState {
  if (s.hasScripts && !s.reviewed) return 'check';
  return s.targets?.api ? 'on' : 'off';
}

// Kept in the phone's KV store as one JSON list.
export class SkillStore {
  private kv: KV;
  private skills: Skill[] = [];
  private listeners = new Set<() => void>();
  constructor(kv: KV) {
    this.kv = kv;
  }
  async load() {
    try {
      const d = JSON.parse((await this.kv.get('skills')) || '[]');
      this.skills = Array.isArray(d) ? d : [];
    } catch {
      this.skills = [];
    }
  }
  onChange(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private async save() {
    await this.kv.set('skills', JSON.stringify(this.skills));
    for (const fn of this.listeners) fn();
  }
  list() {
    return this.skills.map((s) => ({ ...s, state: skillState(s) }));
  }
  get(id: string) {
    const s = this.skills.find((x) => x.id === id);
    return s ? { ...s, state: skillState(s) } : null;
  }

  // Imported skills come in on (the person picked them on M10-1), unless they carry
  // scripts: those wait for "확인했어요" before any AI gets them.
  async add(input: FoundSkill, { on = true } = {}) {
    const fields = clean(input);
    const now = new Date().toISOString();
    const same = this.skills.find((s) => s.name === fields.name && s.source?.ref && s.source.ref === input.source?.ref);
    if (same) {
      Object.assign(same, fields, { hasScripts: !!input.hasScripts, updatedAt: now });
      if (same.hasScripts) same.reviewed = false;
      await this.save();
      return { ...same, state: skillState(same) };
    }
    const s: Skill = {
      id: newId('sk_'),
      ...fields,
      source: { kind: input.source?.kind || 'manual', ref: String(input.source?.ref || '').slice(0, 500) },
      hasScripts: !!input.hasScripts,
      reviewed: false,
      targets: { api: on && !input.hasScripts },
      importedAt: now,
      updatedAt: now,
    };
    this.skills.push(s);
    await this.save();
    return { ...s, state: skillState(s) };
  }

  async update(id: string, patch: Partial<Pick<Skill, 'name' | 'description' | 'body' | 'reviewed'>> & { on?: boolean }) {
    const s = this.skills.find((x) => x.id === id);
    if (!s) return null;
    if (patch.name !== undefined || patch.description !== undefined || patch.body !== undefined) {
      Object.assign(s, clean({ name: patch.name ?? s.name, description: patch.description ?? s.description, body: patch.body ?? s.body }));
    }
    if (patch.reviewed === true) s.reviewed = true;
    if (typeof patch.on === 'boolean') {
      if (patch.on && s.hasScripts && !s.reviewed) throw new Error('스크립트가 든 스킬이에요. 지침을 먼저 읽어 보고 "확인했어요"를 눌러 주세요');
      s.targets = { ...s.targets, api: patch.on };
    }
    s.updatedAt = new Date().toISOString();
    await this.save();
    return { ...s, state: skillState(s) };
  }

  async remove(id: string) {
    const before = this.skills.length;
    this.skills = this.skills.filter((x) => x.id !== id);
    if (this.skills.length !== before) await this.save();
    return this.skills.length !== before;
  }

  // Skills on for this room: the room's own switch wins, else the library's.
  forRoom(room: Room) {
    return this.list().map((s) => {
      const o = (room.skills as Record<string, boolean> | undefined)?.[s.id];
      return { ...s, inRoom: s.state === 'check' ? false : typeof o === 'boolean' ? o : s.state === 'on', overridden: typeof o === 'boolean' };
    });
  }
  // What one AI gets in this room. Only AIs the phone runs itself (key AIs).
  activeFor(room: Room, _agent: Participant) {
    return this.forRoom(room).filter((s) => s.inRoom);
  }
}

// ---- GitHub (M10-1) -------------------------------------------------------
export function parseGithubUrl(url: string) {
  const m = String(url || '').trim().match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/(?:tree|blob)\/([^/]+)(?:\/(.*?))?)?\/?$/i);
  if (!m) return null;
  return { owner: m[1], repo: m[2], branch: m[3] || '', dir: (m[4] || '').replace(/\/?SKILL\.md$/i, '').replace(/\/$/, '') };
}

export async function findGithubSkills(url: string, { fetchImpl = fetch, limit = 40 }: { fetchImpl?: typeof fetch; limit?: number } = {}) {
  const g = parseGithubUrl(url);
  if (!g) throw new Error('github.com/주인/저장소 형식의 주소를 넣어 주세요');
  const get = async (u: string, json = true): Promise<any> => {
    const res = await fetchImpl(u, { headers: { accept: json ? 'application/vnd.github+json' : 'text/plain' } });
    if (res.status === 404) throw new Error('저장소를 찾지 못했어요. 공개 저장소인지 확인해 주세요');
    if (res.status === 403 || res.status === 429) throw new Error('GitHub가 잠시 요청을 막았어요. 몇 분 뒤 다시 해 주세요');
    if (!res.ok) throw new Error(`GitHub 응답 ${res.status}`);
    return json ? res.json() : res.text();
  };
  const branch = g.branch || (await get(`https://api.github.com/repos/${g.owner}/${g.repo}`)).default_branch || 'main';
  const tree = await get(`https://api.github.com/repos/${g.owner}/${g.repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
  const files: string[] = (tree.tree || []).filter((f: any) => f.type === 'blob').map((f: any) => f.path);
  const under = (p: string) => !g.dir || p === g.dir || p.startsWith(g.dir + '/');
  const skillFiles = files.filter((p) => /(^|\/)SKILL\.md$/.test(p) && under(p));
  const out: FoundSkill[] = [];
  for (let i = 0; i < Math.min(skillFiles.length, limit); i += 8) {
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
  return { total: skillFiles.length, skills: out };
}

// ---- starter packs (M10-3) --------------------------------------------------
// Same list and bundled text as the Mac app.
const BUNDLED: Record<string, { description: string; body: string }> = {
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

export type Pack = { id: string; title: string; desc: string; from: string; items?: [string, string][]; bundled?: string[] };
export const PACKS: Pack[] = [
  { id: 'assistants', title: '피클·뮤즈 기본', desc: '일정 정리 규칙, 피클 결과 검토표', from: '이 앱이 미리 써 둔 스킬', bundled: Object.keys(BUNDLED) },
  { id: 'korean', title: '한국어', desc: '번역투 없는 자연스러운 한국어', from: 'K-Humanizer', items: [['evergreentree97/K-Humanizer', 'skills/k-humanizer']] },
  { id: 'research', title: '조사 묶음', desc: '공식 문서로 확인하고 출처 달기, 확신하기 전에 다시 의심하기', from: 'agent-skills',
    items: [['addyosmani/agent-skills', 'skills/source-driven-development'], ['addyosmani/agent-skills', 'skills/doubt-driven-development']] },
  { id: 'dev', title: '개발 묶음', desc: '기획, 테스트, 디버깅, 리뷰, 끝내기 전 확인', from: 'superpowers, agent-skills',
    items: [['obra/superpowers', 'skills/brainstorming'], ['obra/superpowers', 'skills/systematic-debugging'], ['obra/superpowers', 'skills/verification-before-completion'], ['addyosmani/agent-skills', 'skills/test-driven-development'], ['addyosmani/agent-skills', 'skills/code-review-and-quality']] },
];

export async function packSkills(packId: string, { fetchImpl = fetch }: { fetchImpl?: typeof fetch } = {}): Promise<FoundSkill[]> {
  const pack = PACKS.find((p) => p.id === packId);
  if (!pack) throw new Error('없는 묶음이에요');
  if (pack.bundled) return pack.bundled.map((name) => ({ name, ...BUNDLED[name], source: { kind: 'pack' as const, ref: '이 앱이 미리 써 둔 스킬' } }));
  const out: FoundSkill[] = [];
  for (const [repo, dir] of pack.items || []) {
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

// ---- what the AI gets (same wording as the Mac) ---------------------------
export function skillsPrompt(skills: { name: string; description: string }[]) {
  if (!skills.length) return '';
  return [
    '쓸 수 있는 스킬 (사용자가 골라 둔 지침 묶음):',
    ...skills.map((s) => `- ${s.name}: ${s.description}`),
    '지금 질문에 꼭 맞는 스킬이 있으면, 답하기 전에 첫 줄에 "스킬 읽기: 스킬이름" 한 줄만 쓰고 멈추세요. 그러면 그 스킬의 지침을 보내 드려요. 맞는 스킬이 없으면 이 말은 하지 말고 바로 답하세요.',
  ].join('\n');
}

export function requestedSkill<T extends { name: string }>(text: string, skills: T[]): T | null {
  const m = String(text || '').trim().match(/^\[?\s*스킬\s*읽기\s*[:：]\s*([^\n\]]+?)\s*\]?\s*(?:\n|$)/);
  if (!m) return null;
  const want = m[1].replace(/^["'`]|["'`]$/g, '').trim().toLowerCase();
  return skills.find((s) => s.name.toLowerCase() === want) || skills.find((s) => slug(s.name) === slug(want)) || null;
}

export function skillBodyPrompt(s: { name: string; body: string }) {
  return `스킬 "${s.name}"의 지침이에요. 이 지침을 따라 지금 질문에 답하세요. "스킬 읽기"라는 말은 다시 쓰지 마세요.\n\n${s.body.slice(0, BODY_SEND_MAX)}`;
}
