// Who answers when the phone asks an AI (Figma v0.3.0 M20, M21).
// Decided by 다희 (2026-12-25): the subscription on the person's own switched-on computer
// first; when that can't answer, the API right away, without asking.
//
//   1. the computer (Claude Code, Codex … signed in there), live over the hub
//   2. the person's own API key on this phone
//   3. nobody → wait for the computer (AnswerError 'wait')
//
// Whether we will ever include API use in our price is undecided; it would be one more
// step after 2 in apiFor().
import { chat, keyFor, PROVIDERS, type ChatMessage, type ChatRequest } from './providers.ts';
import type { Settings } from './store.ts';
import type { ComputerAi, LinkState, LiveDevice } from './live.ts';
import { newId } from './ids.ts';
import { subjOf as subj } from './korean.ts';

// AIs that live on the computer, and the API that has the same models.
export const API_TWIN: Record<string, string> = { 'claude-cli': 'anthropic', 'codex-cli': 'openai', 'gemini-cli': 'gemini', 'antigravity-cli': 'gemini' };
const ON_COMPUTER = new Set([...Object.keys(API_TWIN), 'muse-cli', 'ollama']);
export const isComputerAi = (provider: string) => ON_COMPUTER.has(provider);

const CLAUDE: Record<string, string> = { haiku: 'claude-haiku-5-5', sonnet: 'claude-sonnet-5-6', opus: 'claude-opus-5-6' };
export function apiModel(provider: string, model: string) {
  if (provider === 'claude-cli') return CLAUDE[model] || (/^claude-/.test(model) ? model : CLAUDE.sonnet);
  const twin = PROVIDERS[API_TWIN[provider]];
  const own = (provider === 'codex-cli' ? /^gpt-/ : /^gemini-/).test(model);
  return own ? model : twin?.defaultModel || '';
}
export function modelLabel(model: string) {
  const c = /^claude-(haiku|sonnet|opus|fable)/.exec(model);
  return c ? c[1][0].toUpperCase() + c[1].slice(1) : model;
}

// "Dahee-MacBook-Pro.local" → "맥북": short enough for a line in the room.
export function shortPc(name = '') {
  if (/macbook|맥북/i.test(name)) return '맥북';
  if (/mac[- _]?mini|맥 ?미니/i.test(name)) return '맥미니';
  if (/imac|아이맥/i.test(name)) return '아이맥';
  return name.replace(/\.(local|lan|home)$/i, '').slice(0, 16) || '컴퓨터';
}

// The short name, or the real one when another computer would be called the same.
export function pcName(d: { id?: string; name?: string } | undefined, all: { id?: string; name?: string; role?: string }[]) {
  const short = shortPc(d?.name);
  const twin = all.some((x) => x.id !== d?.id && x.role !== 'phone' && shortPc(x.name) === short);
  return twin && d?.name ? d.name.replace(/\.(local|lan|home)$/i, '').slice(0, 28) : short;
}

// Why the subscription could not answer.
export type Why = 'off' | 'none' | 'login' | 'limit' | 'busy' | 'lost' | 'turned-off' | 'missing' | 'failed';
export type Via = { by: 'computer' | 'api'; device?: string; model?: string; why?: Why; resets?: string };
export type AnswerRequest = ChatRequest & { onText?: (text: string) => void; onVia?: (via: Via) => void | Promise<void> };

export class AnswerError extends Error {
  code: 'wait' | 'stopped';
  why?: Why;
  device?: string;
  constructor(code: 'wait' | 'stopped', message: string, why?: Why, device?: string) {
    super(message);
    this.code = code;
    this.why = why;
    this.device = device;
  }
}

// What the router needs from the hub link (SyncClient).
export interface Hub {
  devicesNow(): LiveDevice[];
  whenLive?(ms?: number): Promise<void>;
  info?(): { deviceId?: string };
  linkState(): LinkState;
  sendTo(device: string, msg: unknown, id: string): boolean;
  onLive(fn: (type: 'state' | 'devices' | 'message' | 'gone', a?: any, b?: any) => void): () => void;
}

export type Route =
  | { kind: 'phone'; key: boolean }
  | { kind: 'computer'; device: LiveDevice }
  | { kind: 'api'; provider: string; why: Why; device?: LiveDevice }
  | { kind: 'wait'; why: Why; device?: LiveDevice };

const ACK_S = 6;
const QUIET_S = 20; // the computer says "working" every 5 s
const LINK_S = 15; // the phone's own connection dropped: wait this long for it to come back

export class Answerer {
  autoApi = true; // 설정 › AI 상태 › API로 이어서 답하기
  private hub: Hub;
  private call: typeof chat;
  private tickMs: number;

  constructor(hub: Hub, { call = chat, tickMs = 1000 }: { call?: typeof chat; tickMs?: number } = {}) {
    this.hub = hub;
    this.call = call;
    this.tickMs = tickMs;
  }

  prepare() {
    return this.hub.whenLive?.() ?? Promise.resolve();
  }
  me() {
    return this.hub.info?.().deviceId || '';
  }

  computers() {
    const rank = (d: LiveDevice) => (d.online ? 1 : 0);
    return this.hub
      .devicesNow()
      .filter((d) => d.role === 'computer')
      .sort((a, b) => rank(b) - rank(a) || String(b.lastSeenAt || '').localeCompare(String(a.lastSeenAt || '')));
  }

  private computerFor(provider: string): { device?: LiveDevice; ai?: ComputerAi; why?: Why } {
    const all = this.computers();
    if (!all.length) return { why: 'none' };
    const on = all.filter((d) => d.online);
    if (!on.length || this.hub.linkState() !== 'connected') return { device: all[0], why: 'off' };
    const found = on.map((device) => ({ device, ai: device.status?.answer ? device.status.ais?.find((a) => a.id === provider) : undefined }));
    const ready = found.find((f) => f.ai?.state === 'ready');
    if (ready) return ready;
    const not = found.find((f) => f.ai);
    if (not) return { ...not, why: not.ai!.state === 'limit' ? 'limit' : 'login' };
    return { device: on[0], why: on.some((d) => d.status?.answer) ? 'missing' : 'turned-off' };
  }

  private apiFor(provider: string, s: Settings) {
    const twin = API_TWIN[provider];
    return this.autoApi && twin && keyFor(twin, s) ? twin : null;
  }

  route(provider: string, s: Settings): Route {
    if (provider in PROVIDERS) return { kind: 'phone', key: !!keyFor(provider, s) };
    const c = this.computerFor(provider);
    if (c.device && !c.why) return { kind: 'computer', device: c.device };
    const api = this.apiFor(provider, s);
    return api ? { kind: 'api', provider: api, why: c.why!, device: c.device } : { kind: 'wait', why: c.why!, device: c.device };
  }

  // Can this AI take a turn on the phone right now?
  can = (provider: string, s: Settings) => provider in PROVIDERS || (isComputerAi(provider) && this.route(provider, s).kind !== 'wait');

  // Same shape as providers.chat, so the room runner can use it.
  chat = async (provider: string, req: AnswerRequest, s: Settings): Promise<string> => {
    if (!isComputerAi(provider)) return this.call(provider, req, s);
    let { device, why } = this.computerFor(provider);
    let resets: string | undefined;
    if (device && !why) {
      await req.onVia?.({ by: 'computer', device: shortPc(device.name) });
      const r = await this.ask(device, provider, req);
      if (r.text != null) return r.text;
      if (r.code === 'stopped') throw new AnswerError('stopped', `${shortPc(device.name)}에서 멈췄어요`);
      why = r.code;
      resets = r.resets;
      req.onText?.('');
    }
    const api = this.apiFor(provider, s);
    if (!api) throw new AnswerError('wait', '컴퓨터를 기다려요', why, device && shortPc(device.name));
    const model = apiModel(provider, req.model);
    await req.onVia?.({ by: 'api', device: device && shortPc(device.name), model, why, resets });
    return this.call(api, { ...req, model }, s);
  };

  private ask(device: LiveDevice, ai: string, req: AnswerRequest) {
    const id = newId('ask_');
    // Pictures stay on the phone: the command-line programs can't take them.
    const messages = req.messages.map((m: ChatMessage) => ({ role: m.role, content: m.content + (m.images?.length ? `\n(사진 ${m.images.length}장이 있지만 볼 수 없어요)` : '') }));
    return new Promise<{ text?: string; code?: any; resets?: string }>((resolve, reject) => {
      let text = '';
      let acked = false;
      let quiet = 0;
      let unlinked = 0;
      const say = (msg: object) => {
        try {
          return this.hub.sendTo(device.id, { id, ...msg }, id);
        } catch {
          return false;
        }
      };
      const send = () => say({ t: 'ask', ai, model: req.model, system: req.system || '', messages });
      const end = (r: { text?: string; code?: any; resets?: string }) => {
        clearInterval(timer);
        off();
        req.signal?.removeEventListener('abort', abort);
        resolve(r);
      };
      const lose = () => {
        say({ t: 'stop' });
        end({ code: text ? 'lost' : 'off' });
      };
      const abort = () => {
        say({ t: 'stop' });
        clearInterval(timer);
        off();
        reject(Object.assign(new Error('멈췄어요'), { name: 'AbortError' }));
      };
      const off = this.hub.onLive((type, a, b) => {
        // Back after a short drop: ask with the same id, the computer goes on from there.
        if (type === 'state' && a === 'connected') {
          quiet = 0;
          unlinked = 0;
          acked = false;
          send();
        }
        if (type === 'gone' && b === id) return end({ code: text ? 'lost' : 'off' });
        if (type !== 'message' || a !== device.id || b?.id !== id) return;
        quiet = 0;
        acked = true;
        if (b.t === 'delta' && typeof b.text === 'string') {
          if (b.at > text.length) return void send(); // a piece is missing
          text = text.slice(0, b.at) + b.text;
          req.onText?.(text);
        } else if (b.t === 'done') end({ text: String(b.text) });
        else if (b.t === 'error') end({ code: b.code === 'off' ? 'turned-off' : ['login', 'limit', 'busy', 'stopped'].includes(b.code) ? b.code : 'failed', resets: b.resets });
      });
      // Counted in ticks, not clock time: a phone whose app was put away wakes up without
      // having "waited" for minutes, so it won't switch to the paid API by mistake.
      const timer = setInterval(() => {
        const st = this.hub.linkState();
        if (st === 'off') return; // the app is in the background
        if (st !== 'connected') {
          if (++unlinked > LINK_S) lose();
        } else if (++quiet > (acked ? QUIET_S : ACK_S)) lose();
      }, this.tickMs);
      if (req.signal?.aborted) return abort();
      req.signal?.addEventListener('abort', abort);
      if (!send()) lose();
    });
  }
}

// ---- one line for the room (M20-1, M20-2, M20-4) ----
// One line about a computer, the worst news first.
export function pcLine(d: LiveDevice): { text: string; ok: boolean } {
  const ais = (d.status?.ais || []).filter((a) => isComputerAi(a.id)).map((a) => a.state);
  if (!d.online) return { text: '꺼짐', ok: false };
  const note =
    d.status?.answer === false ? '휴대폰 질문에는 답하지 않아요'
    : ais.includes('login') ? '다시 로그인할 AI가 있어요'
    : ais.includes('limit') ? '한도를 다 쓴 AI가 있어요'
    : ais.length ? '구독으로 답해요'
    : '연결한 AI가 없어요';
  return { text: `켜져 있음 · ${note}`, ok: note === '구독으로 답해요' };
}

// What people call the AIs signed in on a computer.
export const COMPUTER_NAMES: Record<string, string> = { 'claude-cli': 'Claude', 'codex-cli': 'ChatGPT', 'antigravity-cli': '안티그래비티', 'gemini-cli': 'Gemini CLI', 'muse-cli': 'Muse Code', ollama: 'Ollama' };

export function viaLine(name: string, v: Via, before?: Via) {
  const pc = v.device || '컴퓨터';
  if (v.by !== 'api') {
    if (before?.by !== 'api') return '';
    return before.why === 'off' || before.why === 'lost' ? `${subj(pc)} 켜졌어요. 이제 구독으로 답해요` : `${subj(name)} 이제 다시 구독으로 답해요`;
  }
  if (before?.by === 'api' && before.why === v.why && v.why !== 'lost') return ''; // said already
  switch (v.why) {
    case 'limit': return `${name} 구독 한도를 다 써서 API로 답해요${v.resets ? ` · ${v.resets}에 돌아와요` : ''}`;
    case 'login': return `${pc}의 ${name} 로그인이 끝나서 API로 답해요`;
    case 'lost': return `답하던 중에 ${subj(pc)} 끊겨서 API로 처음부터 다시 써요`;
    case 'busy': return `${subj(pc)} 다른 질문에 답하고 있어서 ${subj(name)} API로 답해요`;
    case 'turned-off': return `${subj(pc)} 휴대폰 질문에 답하지 않게 되어 있어서 ${subj(name)} API로 답해요`;
    case 'missing': return `${pc}에 ${name} 연결이 없어서 API로 답해요`;
    case 'none': return `연결한 컴퓨터가 없어서 ${subj(name)} API로 답해요`;
    case 'failed': return `${pc}에서 답하지 못해서 ${subj(name)} API로 답해요`;
    default: return `${subj(pc)} 꺼져서 ${subj(name)} API로 답해요`;
  }
}
export function waitText(why: Why | undefined, name: string, device?: string) {
  const pc = device || '컴퓨터';
  switch (why) {
    case 'limit': return `${name} 구독 한도를 다 썼어요. 한도가 돌아오면 이어서 답해요.`;
    case 'login': return `${pc}의 ${name} 로그인이 끝났어요. 다시 로그인하면 이어서 답해요.`;
    case 'turned-off': return `${pc}의 설정에서 "이 컴퓨터의 AI가 답하기"를 켜면 이어서 답해요.`;
    case 'missing': return `${pc}에서 ${name} 연결을 마치면 이어서 답해요.`;
    case 'none': return '컴퓨터에 앱을 깔고 같은 아이디로 로그인하면 이어서 답해요.';
    case 'busy': case 'failed': return `${pc}에서 지금은 답하지 못했어요. 조금 뒤에 다시 물어봐 주세요.`;
    default: return `${subj(pc)} 켜지면 이어서 답해요.`;
  }
}
// "맥북 · 구독", "API · Sonnet"
export const viaMeta = (v?: Via) => (!v ? '' : v.by === 'computer' ? `${v.device} · 구독` : `API · ${modelLabel(v.model || '')}`);

// AI와 팀 rows: where this AI answers from right now.
export function routeLabel(a: Answerer, provider: string, s: Settings) {
  if (!(provider in PROVIDERS) && !isComputerAi(provider)) return '맥에서만';
  const r = a.route(provider, s);
  return r.kind === 'phone' ? '휴대폰' : r.kind === 'computer' ? shortPc(r.device.name) : r.kind === 'api' ? 'API' : r.device ? `${shortPc(r.device.name)} 기다림` : '컴퓨터 필요';
}
