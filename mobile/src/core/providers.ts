// AI providers the phone can call by itself, straight from the phone with the
// user's own key (no server in between). The Mac-only kinds (CLI logins such as
// Claude Code / Codex / Gemini CLI, Ollama, copy-paste) answer only on the Mac.
import type { Settings, SettingKey } from './store.ts';

export type ChatMessage = { role: 'user' | 'assistant'; content: string; images?: { mime: string; data: string }[] };
export type ChatRequest = { model: string; system?: string; messages: ChatMessage[]; signal?: AbortSignal };

type Provider = {
  id: string;
  label: string;
  note: string; // one line for the connect screen
  free: boolean;
  keyName: SettingKey;
  keyUrl: string;
  defaultModel: string;
  chat(req: ChatRequest, key: string, s: Settings): Promise<string>;
  listModels(key: string, s: Settings): Promise<string[]>;
};

async function postJson(url: string, body: unknown, headers: Record<string, string>, signal?: AbortSignal) {
  const res = await fetch(url, { method: 'POST', signal, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) throw new ProviderError(res.status, text);
  return JSON.parse(text);
}
async function getJson(url: string, headers: Record<string, string>) {
  const res = await fetch(url, { headers });
  const text = await res.text();
  if (!res.ok) throw new ProviderError(res.status, text);
  return JSON.parse(text);
}

// Errors in plain words, so the room can say what to do next.
export class ProviderError extends Error {
  status: number;
  kind: 'key' | 'quota' | 'busy' | 'other';
  constructor(status: number, body: string) {
    const kind = status === 401 || status === 403 || /api key|API_KEY_INVALID|invalid.*key/i.test(body) ? 'key' : status === 429 || /quota|rate limit|RESOURCE_EXHAUSTED/i.test(body) ? 'quota' : status >= 500 ? 'busy' : 'other';
    const msg =
      kind === 'key' ? '키가 맞지 않아요. 복사할 때 앞뒤 빈칸이 들어갔는지 확인해 주세요.' :
      kind === 'quota' ? '무료 한도를 다 썼거나 너무 자주 불렀어요. 잠시 뒤에 다시 하거나 다른 AI로 이어서 답하게 해 보세요.' :
      kind === 'busy' ? 'AI 서버가 바빠요. 잠시 뒤에 다시 해 보세요.' :
      `${status}: ${body.slice(0, 300)}`;
    super(msg);
    this.status = status;
    this.kind = kind;
  }
}

const toOpenAI = (messages: ChatMessage[]) =>
  messages.map((m) =>
    m.images?.length
      ? { role: m.role, content: [{ type: 'text', text: m.content }, ...m.images.map((i) => ({ type: 'image_url', image_url: { url: `data:${i.mime};base64,${i.data}` } }))] }
      : { role: m.role, content: m.content },
  );

function openaiCompatible(o: Omit<Provider, 'chat' | 'listModels'> & { base: (s: Settings) => string; filter?: (id: string) => boolean }): Provider {
  return {
    ...o,
    async chat({ model, system, messages, signal }, key, s) {
      const data = await postJson(
        `${o.base(s)}/chat/completions`,
        { model: model || o.defaultModel || (await this.listModels(key, s))[0], messages: [...(system ? [{ role: 'system', content: system }] : []), ...toOpenAI(messages)] },
        { authorization: `Bearer ${key}` },
        signal,
      );
      return data.choices?.[0]?.message?.content ?? '';
    },
    async listModels(key, s) {
      const data = await getJson(`${o.base(s)}/models`, { authorization: `Bearer ${key}` });
      return (data.data || []).map((m: any) => m.id).filter(o.filter || (() => true)).sort();
    },
  };
}

export const PROVIDERS: Record<string, Provider> = {
  gemini: {
    id: 'gemini',
    label: 'Gemini API',
    note: '무료 한도 · 키 발급 1분 · 추천',
    free: true,
    keyName: 'GEMINI_API_KEY',
    keyUrl: 'https://aistudio.google.com/apikey',
    defaultModel: 'gemini-3.6-flash',
    async chat({ model, system, messages, signal }, key) {
      const contents = messages.map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [...(m.images || []).map((i) => ({ inline_data: { mime_type: i.mime, data: i.data } })), { text: m.content }],
      }));
      const data = await postJson(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model || this.defaultModel)}:generateContent`,
        { contents, ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}) },
        { 'x-goog-api-key': key },
        signal,
      );
      return (data.candidates?.[0]?.content?.parts || []).map((p: any) => p.text || '').join('');
    },
    async listModels(key) {
      const data = await getJson('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { 'x-goog-api-key': key });
      return (data.models || []).filter((m: any) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m: any) => String(m.name).replace(/^models\//, ''));
    },
  },
  groq: openaiCompatible({ id: 'groq', label: 'Groq', note: '무료 · 빠른 오픈 모델', free: true, keyName: 'GROQ_API_KEY', keyUrl: 'https://console.groq.com/keys', defaultModel: '', base: () => 'https://api.groq.com/openai/v1', filter: (id) => !/whisper|tts|guard/i.test(id) }),
  openrouter: openaiCompatible({ id: 'openrouter', label: 'OpenRouter', note: ':free 모델만 쓰면 무료', free: true, keyName: 'OPENROUTER_API_KEY', keyUrl: 'https://openrouter.ai/keys', defaultModel: 'openrouter/free', base: () => 'https://openrouter.ai/api/v1', filter: (id) => id.endsWith(':free') }),
  openai: openaiCompatible({ id: 'openai', label: 'OpenAI API', note: '유료 키가 있을 때', free: false, keyName: 'OPENAI_API_KEY', keyUrl: 'https://platform.openai.com/api-keys', defaultModel: 'gpt-6.2-sol', base: (s) => (s.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '') }),
  anthropic: {
    id: 'anthropic',
    label: 'Claude API',
    note: '유료 키가 있을 때',
    free: false,
    keyName: 'ANTHROPIC_API_KEY',
    keyUrl: 'https://console.anthropic.com/settings/keys',
    defaultModel: 'claude-opus-5-5',
    async chat({ model, system, messages, signal }, key) {
      const data = await postJson(
        'https://api.anthropic.com/v1/messages',
        {
          model: model || this.defaultModel,
          max_tokens: 4096,
          system: system || undefined,
          messages: messages.map((m) =>
            m.images?.length
              ? { role: m.role, content: [...m.images.map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.mime, data: i.data } })), { type: 'text', text: m.content }] }
              : { role: m.role, content: m.content },
          ),
        },
        { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
        signal,
      );
      if (data.stop_reason === 'refusal') return '(응답이 거절되었습니다)';
      return (data.content || []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
    },
    async listModels(key) {
      const data = await getJson('https://api.anthropic.com/v1/models?limit=100', { 'x-api-key': key, 'anthropic-version': '2023-06-01' });
      return (data.data || []).map((m: any) => m.id);
    },
  },
};

// Providers that only exist on the Mac (a room synced from the Mac can have them).
export const MAC_ONLY: Record<string, string> = {
  'claude-cli': 'Claude Code',
  'codex-cli': 'Codex',
  'gemini-cli': 'Gemini CLI',
  'antigravity-cli': '안티그래비티',
  'muse-cli': 'Muse Code',
  'copilot-cli': 'Copilot',
  ollama: 'Ollama',
  manual: '복사·붙여넣기',
  huggingface: 'Hugging Face',
  mock: '테스트',
};

export const isPhoneProvider = (id: string) => id in PROVIDERS;
export const keyFor = (id: string, s: Settings) => (PROVIDERS[id] ? s[PROVIDERS[id].keyName] || '' : '');
export const connectedProviders = (s: Settings) => Object.values(PROVIDERS).filter((p) => !!s[p.keyName]);

export async function chat(providerId: string, req: ChatRequest, s: Settings) {
  const p = PROVIDERS[providerId];
  if (!p) throw Object.assign(new Error(`${MAC_ONLY[providerId] || providerId}은(는) 맥에서만 답할 수 있어요`), { macOnly: true });
  const key = keyFor(providerId, s);
  if (!key) throw Object.assign(new Error(`${p.label} 키가 없어요. 설정 › AI 연결에서 넣어 주세요`), { noKey: true });
  return p.chat(req, key, s);
}

// "연결 확인": the cheapest call that proves the key works.
export async function checkKey(providerId: string, key: string, s: Settings = {}) {
  const p = PROVIDERS[providerId];
  const models = await p.listModels(key.trim(), s);
  return { ok: true, models: models.slice(0, 50) };
}
