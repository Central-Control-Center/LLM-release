// AI 연결 list: method tabs, name search (Korean names too) and grouping.
// Pure functions so they can be tested with node:test.

export const METHOD_TABS = [
  { id: 'all', label: '전체', match: () => true },
  { id: 'ready', label: '사용 가능', match: (i) => i.status === 'ready' },
  { id: 'free', label: '무료', match: (i) => i.cost !== 'paid' && i.kind !== 'manual' },
  { id: 'login', label: '구독 로그인', match: (i) => i.kind === 'cli' },
  { id: 'key', label: 'API 키', match: (i) => i.kind === 'key' },
  { id: 'local', label: '내 컴퓨터', match: (i) => i.where === 'local' },
  { id: 'assistant', label: 'AI 비서', match: (i) => i.kind === 'manual' },
];

// Other names people type for each AI (Korean spellings, company names).
const ALIASES = {
  'gemini-cli': '제미나이 구글 google',
  gemini: '제미나이 구글 google ai studio',
  'codex-cli': '코덱스 챗gpt chatgpt openai 오픈ai',
  'claude-cli': '클로드 코드 claude code anthropic 앤트로픽',
  anthropic: '클로드 claude 앤트로픽',
  openai: '오픈ai 챗gpt chatgpt gpt lm studio',
  'antigravity-cli': '안티그래비티 agy 구글 google',
  'muse-cli': '뮤즈 코드 메타 meta spark ember',
  ollama: '올라마 로컬',
  groq: '그록',
  openrouter: '오픈라우터',
  exaone: '엑사원 lg 엘지',
  nvidia: '엔비디아 nim',
  huggingface: '허깅페이스 hf',
  'manual-pickle': '피클 pickle',
  'manual-muse': '뮤즈 muse 메타',
  'manual-duet': '듀엣 duet 클로드',
  'manual-app': '챗gpt 클로드 제미나이 앱',
};

const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, '');

export function searchMatch(item, query) {
  const q = norm(query);
  if (!q) return true;
  return [item.name, item.id, item.roomName, item.method, ALIASES[item.id]].some((t) => norm(t).includes(q));
}

// A search looks through every tab; otherwise the chosen tab filters.
export function filterItems(items, { tab = 'all', query = '' } = {}) {
  if (String(query).trim()) return items.filter((i) => searchMatch(i, query));
  const t = METHOD_TABS.find((x) => x.id === tab) || METHOD_TABS[0];
  return items.filter(t.match);
}

export function tabCounts(items) {
  return Object.fromEntries(METHOD_TABS.map((t) => [t.id, items.filter(t.match).length]));
}

// "계정으로 연결" rows sit above the rest of the list.
export function splitAccounts(items) {
  return { accounts: items.filter((i) => i.account), others: items.filter((i) => !i.account) };
}

// Muse Code's model ids → one choice per family (newest version), lightest first.
const MUSE_FAMILIES = [
  { family: 'ember', name: 'Muse Ember', desc: '빠르고 가벼워요. 짧은 정리, 분류' },
  { family: 'spark', name: 'Muse Spark', desc: '추천 · 대부분의 일에 충분해요. 글, 코드, 검토' },
  { family: 'wonder', name: 'Muse Wonder', desc: '깊게 생각해요. 사용량이 더 빨리 줄어요' },
];
export function museChoices(models) {
  const version = (id) => (id.match(/\d+/g) || []).map(Number);
  const newer = (a, b) => {
    const [x, y] = [version(a), version(b)];
    for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (y[i] || 0) - (x[i] || 0);
    return a.length - b.length;
  };
  return MUSE_FAMILIES.map((f) => ({ ...f, id: models.filter((m) => m.startsWith(`muse-${f.family}`)).sort(newer)[0] || '' }));
}
export function museModelName(id) {
  if (!id) return '기본';
  return id.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
}

// Ready ones first, then the rest; keeps the order the server sent inside each group.
export function groupItems(items) {
  const ready = items.filter((i) => i.status === 'ready');
  const rest = items.filter((i) => i.status !== 'ready');
  return [
    { title: '바로 쓸 수 있어요', items: ready },
    { title: '설치하거나 키를 넣으면 써요', items: rest },
  ].filter((g) => g.items.length);
}
