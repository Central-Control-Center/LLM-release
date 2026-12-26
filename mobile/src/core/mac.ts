// Link to the user's Mac app on the same Wi-Fi or Tailscale. Pairing trades the
// 6-digit code shown on the Mac (menu › 휴대폰 연결) for an access token:
//   GET  /pair        → { app: 'llm-control-center', name }
//   POST /pair {code} → { token }
// After that every /api call sends `Authorization: Bearer <token>`.
// Everything here is optional: the app works fully without a Mac.
import { isPrivateHost } from './sync.ts';

export type SessionStatus = 'working' | 'waiting' | 'done' | 'saved';
export type MacSession = {
  id: string;
  source: string;
  title: string;
  project?: string;
  updatedAt?: string;
  device?: string;
  status?: SessionStatus;
  lastActivityAt?: string;
  waitingFor?: string;
};
export type Approval = {
  id: string;
  roomId: string;
  roomTitle: string;
  agent: string;
  folder: string;
  files: { path: string; added: number; removed: number; created?: boolean }[];
  state?: 'pending' | 'applied' | 'rejected' | 'reverted' | 'conflict';
  createdAt: string;
  decidedAt?: string | null;
  by?: string | null; // the phone that answered, null = the computer itself
  conflict?: string[];
};
export type FileDiff = { path: string; created: boolean; added: number; removed: number; lines: { k: '+' | '-' | ' ' | '…'; s: string }[]; more: number };
export type WaitingItem = { kind: 'session' | 'room'; id: string; title: string; source?: string; roomId?: string; waitingFor?: string; since?: string };
export type TaskItem = { roomId: string; roomTitle: string; id: string; title: string; owner: string; state: 'todo' | 'doing' | 'waiting' | 'done'; failed?: boolean; updatedAt?: string };
export type Inbox = { approvals: Approval[]; waiting: WaitingItem[]; tasks: TaskItem[] };
export type MacLink = { base: string; token: string; name: string };
export type MacAccount = { status: string; plan: string; model: string; expired: boolean };
export type MacLogin = { step: 'idle' | 'install' | 'browser' | 'check' | 'done' | 'error'; installing: boolean; url: string; takesCode: boolean; codeSent: boolean; from: string; error: string };

export const DEFAULT_PORT = 4317;

// "192.168.0.12" / "192.168.0.12:4317" / "http://host:port" → "http://host:port"
export function normalizeAddress(input: string) {
  let a = String(input || '').trim().replace(/\/+$/, '');
  if (!a) throw new Error('맥 주소를 넣어 주세요. 예: 192.168.0.12:4317');
  if (!/^https?:\/\//.test(a)) a = 'http://' + a;
  let u: URL;
  try {
    u = new URL(a);
  } catch {
    throw new Error('주소를 다시 확인해 주세요. 예: 192.168.0.12:4317');
  }
  if (u.protocol === 'http:' && !isPrivateHost(u.hostname)) throw new Error('같은 Wi-Fi나 Tailscale 주소만 http로 연결할 수 있어요');
  if (!u.port && u.protocol === 'http:') u.port = String(DEFAULT_PORT);
  return `${u.protocol}//${u.host}`;
}

const TIMEOUT_MS = 6000;

async function req(base: string, path: string, { method = 'GET', body, token, fetchImpl = fetch }: { method?: string; body?: unknown; token?: string; fetchImpl?: typeof fetch } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(base + path, {
      method,
      signal: ctrl.signal,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || `맥 응답 오류 (${res.status})`), { status: res.status });
    return data;
  } catch (err: any) {
    if (err.name === 'AbortError' || /Network request failed|fetch failed|ECONNREFUSED/i.test(err.message)) throw Object.assign(new Error('맥에 닿지 않아요. 맥이 켜져 있고 같은 Wi-Fi인지 확인해 주세요'), { offline: true });
    throw err;
  } finally {
    clearTimeout(t);
  }
}

export async function pair(address: string, code: string, fetchImpl: typeof fetch = fetch): Promise<MacLink> {
  const base = normalizeAddress(address);
  const digits = String(code).replace(/\D/g, '');
  if (digits.length !== 6) throw new Error('맥에 나온 숫자 6자리를 넣어 주세요');
  const hello = await req(base, '/pair', { fetchImpl }).catch((err) => {
    if (err.status === 404) throw new Error('맥에서 메뉴 › 휴대폰 연결을 먼저 켜 주세요');
    throw err;
  });
  if (hello.app !== 'llm-control-center') throw new Error('LLM Control Center 맥 앱이 아니에요. 주소를 확인해 주세요');
  const res = await req(base, '/pair', { method: 'POST', body: { code: digits }, fetchImpl }).catch((err) => {
    if (err.status === 401 || err.status === 403) throw new Error('번호가 맞지 않아요. 맥 화면의 새 번호를 넣어 주세요');
    if (err.status === 429) throw new Error('여러 번 틀려서 잠겼어요. 30초 뒤에 다시 해 주세요');
    throw err;
  });
  if (!res.token) throw new Error('맥이 연결을 거절했어요');
  return { base, token: res.token, name: String(hello.name || '맥') };
}

export class MacClient {
  link: MacLink;
  private fetchImpl: typeof fetch;
  constructor(link: MacLink, fetchImpl: typeof fetch = fetch) {
    this.link = link;
    this.fetchImpl = fetchImpl;
  }
  private get(path: string) {
    return req(this.link.base, path, { token: this.link.token, fetchImpl: this.fetchImpl });
  }
  async ping() {
    await this.get('/api/sync');
    return true;
  }
  async sessions(): Promise<MacSession[]> {
    const list = await this.get('/api/sessions');
    return Array.isArray(list) ? list : [];
  }
  async session(id: string) {
    return this.get(`/api/sessions/${encodeURIComponent(id)}`);
  }
  // Older Mac app versions don't have the inbox yet: show an empty one.
  async inbox(): Promise<Inbox> {
    try {
      const d = await this.get('/api/inbox');
      return { approvals: d.approvals || [], waiting: d.waiting || [], tasks: d.tasks || [] };
    } catch (err: any) {
      if (err.status === 404) return { approvals: [], waiting: [], tasks: [] };
      throw err;
    }
  }
  // 휴대폰에서 Mac의 Claude 로그인 (Figma M14). Older Mac apps answer 404: null.
  async claudeAccount(): Promise<MacAccount | null> {
    try {
      return await this.get('/api/accounts/claude-cli');
    } catch (err: any) {
      if (err.status === 404) return null;
      throw err;
    }
  }
  claudeLogin(): Promise<MacLogin> {
    return this.get('/api/accounts/claude-cli/login');
  }
  startClaudeLogin(): Promise<MacLogin> {
    return req(this.link.base, '/api/accounts/claude-cli/login', { method: 'POST', body: { from: 'phone' }, token: this.link.token, fetchImpl: this.fetchImpl });
  }
  // The one-time code only works with the secret the Mac's waiting Claude Code holds, and is not kept.
  sendClaudeCode(code: string): Promise<MacLogin> {
    return req(this.link.base, '/api/accounts/claude-cli/login/code', { method: 'POST', body: { code }, token: this.link.token, fetchImpl: this.fetchImpl });
  }
  cancelClaudeLogin(): Promise<MacLogin> {
    return req(this.link.base, '/api/accounts/claude-cli/login', { method: 'DELETE', token: this.link.token, fetchImpl: this.fetchImpl });
  }
  async decide(id: string, decision: 'approve' | 'reject' | 'revert'): Promise<Approval> {
    const e: any = await req(this.link.base, `/api/approvals/${encodeURIComponent(id)}`, { method: 'POST', body: { decision }, token: this.link.token, fetchImpl: this.fetchImpl });
    return { ...e, agent: e.agent?.name ?? e.agent, by: e.by?.name ?? null, decidedAt: e.updatedAt };
  }
  async diff(id: string): Promise<FileDiff[]> {
    const { files } = await this.get(`/api/approvals/${encodeURIComponent(id)}?view=diff`);
    if (!Array.isArray(files?.[0]?.lines)) throw new Error('컴퓨터 앱을 새 버전으로 바꾸면 여기서도 볼 수 있어요');
    return files;
  }
}
