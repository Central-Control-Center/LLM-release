// LLM Control Center — local server (zero npm dependencies).
//   node server.js        → http://127.0.0.1:4317
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './src/store.js';
import { providerInfo, listModels, chat as providerChat } from './src/providers.js';
import { setupStatus, recommend, readyProviders } from './src/setup.js';
import { forgetAntigravityProbe } from './src/googleCli.js';
import { RoomRunner, makeRoom, makeParticipant, cleanRules, cleanAskFor, RULES_MAX, LEAD_RULES_MAX, draftRules, llmNameOf, parseAiInstructions, serializeAiInstructions, cleanInstructionSkip, INSTRUCTION_MODES, INSTRUCTIONS_MAX, AI_INSTRUCTIONS_MAX } from './src/rooms.js';
import { aiStatus } from './src/aiStatus.js';
import { contextInfo, draftSummary, continueRoom } from './src/continueRoom.js';
import { hookKey, hookPrefs, saveHook, postHook, deliverTurn, POLL_MINUTES } from './src/hooks.js';
import { SessionLibrary } from './src/importers/index.js';
import { makeGuard, SECURITY_HEADERS, isLoopback } from './src/security.js';
import { SyncEngine } from './src/sync/engine.js';
import { Notifier } from './src/notify.js';
import { EditStore, editDiff, editSummary, workPrefs, checkFolder, allowedFolder } from './src/work.js';
import { resumeCommand, openInTerminal } from './src/sessionStatus.js';
import { SkillStore, TARGETS, PACKS, findGithubSkills, packSkills } from './src/skills.js';
import { RoomKeyStore, SCOPES, RECENT_LIMIT } from './src/roomKeys.js';
import { createRoomMcp } from './src/mcp.js';
import { MuseAccount } from './src/museAccount.js';
import { CliAccount, ACCOUNT_KINDS, forgetAccountProbe } from './src/cliAccounts.js';
import { forgetProbe } from './src/museCode.js';
import { HubAnswer } from './src/hubAnswer.js';
import { HubInbox } from './src/hubInbox.js';
import { OutsideLink, checkRelay } from './src/outside.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SUMMARY_TIMEOUT_MS = Number(process.env.LLMCC_SUMMARY_TIMEOUT_MS || 90_000);
const SECRET_KEYS = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'OPENROUTER_API_KEY', 'GROQ_API_KEY', 'HF_TOKEN', 'EXAONE_API_KEY', 'NVIDIA_API_KEY'];
const SETTING_KEYS = [...SECRET_KEYS, 'OPENAI_BASE_URL', 'OLLAMA_BASE_URL', 'GEMINI_CLI_PATH', 'CODEX_CLI_PATH', 'CLAUDE_CLI_PATH', 'ANTIGRAVITY_CLI_PATH', 'MUSE_CLI_PATH', 'CUSTOM_SOURCES'];
const SOURCE_LABEL = { 'claude-code': 'Claude Code', codex: 'Codex', 'gemini-cli': 'Gemini CLI', 'copilot-cli': 'Copilot CLI', opencode: 'OpenCode', pi: 'pi', chatgpt: 'ChatGPT', 'claude-ai': 'Claude.ai', upload: '업로드' };

export function createApp({
  dataDir = process.env.LLMCC_DATA || path.join(__dirname, 'data'),
  home,
  chatFn,
  available,
  limits,
  syncFetch,
  syncLive = true,
  syncKdf,
  hubAis, // what this computer can answer phones with (tests pass a fake list)
  deviceName,
  token = process.env.LLMCC_TOKEN || '',
  opener = openInTerminal, // (command) → { opened, reason? }: opens a session in its own tool
  hookFetch = (...a) => fetch(...a), // fetch used for AI webhooks (tests pass a fake)
  livePoll = true, // watch session files for status changes in the background
  allowedHosts = (process.env.LLMCC_ALLOWED_HOSTS || '').split(',').filter(Boolean),
  skillFetch, // fetch used for GitHub skill imports (tests pass a fake)
  museFetch, // fetch used for the Muse Code installer (tests pass a fake)
  accountFetch, // fetch used for the Claude Code / Codex installers (tests pass a fake)
  outsideWebSocket, // WebSocket class for the 바깥에서 들어오기 relay link (tests pass a fake)
  outsideLive = true, // connect to the relay when 바깥에서 들어오기 is on
} = {}) {
  const guard = makeGuard({ token, allowedHosts });
  const store = new Store(dataDir);
  const edits = new EditStore(path.join(dataDir, 'edits'));
  const notifier = new Notifier({ store });
  const muse = new MuseAccount({ store, notifier, home: home || process.env.LLMCC_HOME || undefined, ...(museFetch ? { fetchImpl: museFetch } : {}) });
  // "계정으로 연결" rows other than Muse Code: one CliAccount per official program (Figma v0.3.0 28–29).
  const accounts = Object.fromEntries(Object.keys(ACCOUNT_KINDS).map((id) => [id, new CliAccount(id, { store, home: home || process.env.LLMCC_HOME || undefined, ...(accountFetch ? { fetchImpl: accountFetch } : {}) })]));
  // 스킬 보관함: device-local, and installs into CLI skill folders under `home`.
  const skills = new SkillStore(path.join(dataDir, 'skills.json'), { home: home || process.env.LLMCC_HOME || undefined });
  const runner = new RoomRunner(store, {
    edits,
    skills,
    ...(chatFn ? { chatFn } : {}),
    ...(limits ? { limits } : {}),
    // AIs connected right now (mock excluded), best first; used for auto participants.
    available: available || (async () => (await readyProviders(store.getSettings(), { home })).filter((a) => a.id !== 'mock')),
  });
  // A copy & paste AI with a webhook gets its turn pushed right away (screen 21).
  runner.onManual = ({ roomId, room, agent, requestId, prompt }) =>
    deliverTurn({
      store,
      fetchImpl: hookFetch,
      agent,
      payload: {
        type: 'turn',
        room: { id: roomId, title: room?.title || '' },
        ai: agent.name,
        llm: agent.llm || agent.name,
        requestId,
        prompt,
        reply: { method: 'POST', path: '/api/hooks/reply', body: { requestId, reply: '답 내용' } },
      },
      onSwitch: ({ fallback }) =>
        runner.addSystemMessage(roomId, `${agent.name} 웹훅이 3번 연달아 실패해서 ${fallback === 'poll' ? `${POLL_MINUTES}분마다 확인하는 방식` : '붙여넣기'}으로 바꿨어요. 설정 > AI 연결에서 다시 켤 수 있어요.`, '새 글 알림'),
    }).catch(() => null);
  // 방 주소: AIs join a room by themselves over MCP with their own key (Figma v0.3.0 22–23).
  runner.setMaxListeners(0); // wait_for_turn listens on runner events
  const roomKeys = new RoomKeyStore(path.join(dataDir, 'roomkeys.json'));
  const roomMcp = createRoomMcp({ store, runner, keys: roomKeys });
  const outside = new OutsideLink({ dir: dataDir, keys: roomKeys, mcp: roomMcp, ...(outsideWebSocket ? { WebSocketImpl: outsideWebSocket } : {}) });
  if (outsideLive) outside.start();
  const library = new SessionLibrary({
    home,
    importsDir: store.importsDir(),
    customSources: () => (Array.isArray(store.getSettings().CUSTOM_SOURCES) ? store.getSettings().CUSTOM_SOURCES : []),
  });
  const sseClients = new Map(); // roomId -> Set<res>

  // Account sync (optional): local-first, end-to-end encrypted, via a relay.
  const sync = new SyncEngine({
    store,
    dir: path.join(dataDir, 'sync'),
    localSessions: library,
    live: syncLive,
    ...(syncFetch ? { fetchImpl: syncFetch } : {}),
    ...(syncKdf ? { kdf: syncKdf } : {}),
    ...(deviceName ? { deviceName } : {}),
    onLive: (...a) => {
      hubAnswer.handle(...a);
      hubInbox.handle(...a);
    },
    onRemoteChange: ({ rooms, deleted }) => {
      for (const id of [...rooms, ...deleted]) {
        for (const res of sseClients.get(id) || []) res.write(`event: synced\ndata: ${JSON.stringify({ roomId: id, deleted: deleted.has(id) })}\n\n`);
      }
    },
  });
  // The phone asks over the hub, this computer's own signed-in AIs answer (Figma v0.3.0 37).
  const hubAnswer = new HubAnswer({ sync, store, home, ...(chatFn ? { chatFn } : {}), ...(hubAis ? { listAis: hubAis } : {}), onChange: () => broadcast('sync', { live: sync.liveInfo() }) });
  const getSession = (id) => (String(id).startsWith('r_') ? sync.remoteSession(id) : library.get(id));

  // ---- app-wide event stream (/api/events): notifications, inbox, session status ----
  const eventClients = new Set();
  const broadcast = (type, data) => {
    for (const res of eventClients) res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  const inboxChanged = () => {
    broadcast('inbox', { changed: true });
    hubInbox.changed();
  };
  notifier.on('notify', (n) => {
    broadcast('notify', n);
    hubInbox.notify(n);
  });
  const subj = (name) => {
    const c = String(name).charCodeAt(String(name).length - 1);
    return name + (c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 ? '이' : '가');
  };

  const runStarted = new Map(); // roomId -> { at, msgCount }
  runner.on('event', ({ roomId, type, data }) => {
    for (const res of sseClients.get(roomId) || []) res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
    const room = () => store.getRoom(roomId);
    if (type === 'status') {
      if (data.running && !runStarted.has(roomId)) runStarted.set(roomId, { at: Date.now(), count: room()?.messages.length || 0 });
      if (!data.running && runStarted.has(roomId)) {
        const { at, count } = runStarted.get(roomId);
        runStarted.delete(roomId);
        const r = room();
        if (!r) return;
        const fresh = r.messages.slice(count);
        // A muted AI (bell off in the AI status tab) never raises a notification of its own.
        const muted = new Set(r.participants.filter((p) => p.muted).map((p) => p.id));
        const failed = fresh.filter((m) => m.error && !muted.has(m.author.id));
        if (failed.length) notifier.notify({ kind: 'failed', title: `${r.title}: ${subj(failed[0].author.name)} 실패했어요`, body: '대화방에서 다시 보내거나 빼고 이어갈 수 있어요', roomId });
        else if (Date.now() - at >= 20000 && fresh.some((m) => m.author.type === 'agent')) notifier.notify({ kind: 'done', title: `${r.title}: 맡긴 일이 끝났어요`, roomId });
      }
      inboxChanged();
    } else if (type === 'message' && data.approval?.state === 'pending') {
      const r = room();
      notifier.notify({ kind: 'waiting', title: `${subj(data.author.name)} 승인을 기다려요`, body: `${r?.title || ''} · ${data.approval.text}`, roomId, key: `approval:${data.id}`, topic: 'approval' });
      inboxChanged();
    } else if (type === 'message' && data.kind === 'no-owner') {
      const r = room();
      notifier.notify({ kind: 'waiting', title: '맡을 AI가 없는 일이 있어요', body: `${r?.title || ''} · ${data.task}`, roomId, key: `no-owner:${data.id}` });
    } else if (type === 'message' && data.kind === 'manual') {
      const r = room();
      if (r?.participants.find((p) => p.id === data.agentId)?.muted) return;
      notifier.notify({ kind: 'waiting', title: `${subj(data.author.name)} 내 답을 기다려요`, body: r?.title || '', roomId, key: `manual:${data.requestId}` });
    } else if (type === 'edit' && data.state === 'pending') {
      notifier.notify({ kind: 'waiting', title: `${subj(data.agent.name)} 파일 ${data.files.length}개를 고치려 해요`, body: `${data.roomTitle} · 허락이 필요해요`, roomId, key: `edit:${data.id}`, topic: 'approval', editId: data.id });
      inboxChanged();
    } else if (type === 'edit' || type === 'tasks') inboxChanged();
    else if (type === 'round') {
      const r = room();
      notifier.notify({ kind: 'rounds', title: `${r?.title || '대화방'}: AI끼리 ${data.done}/${data.rounds} 라운드`, roomId });
    }
  });

  // Session files of other tools: status changes → event stream, "waiting" → notification.
  const lastStatus = new Map();
  let primed = false;
  const pollSessions = () => {
    let list;
    try {
      list = library.list();
    } catch {
      return;
    }
    let changed = false;
    for (const s of list) {
      if (s.status === 'saved') continue;
      const prev = lastStatus.get(s.id);
      if (prev === s.status) continue;
      lastStatus.set(s.id, s.status);
      if (!primed) continue;
      changed = true;
      broadcast('session-status', { id: s.id, status: s.status });
      if (s.status === 'waiting' && prev === 'working') {
        notifier.notify({ kind: 'waiting', title: `${SOURCE_LABEL[s.source] || s.source} 세션이 내 답을 기다려요`, body: s.title, sessionId: s.id, key: `session:${s.id}:${s.lastActivityAt}` });
      }
    }
    primed = true;
    if (changed) inboxChanged();
  };
  const timers = [];
  if (livePoll) {
    pollSessions();
    timers.push(setInterval(pollSessions, 10000));
    timers.push(setInterval(() => notifier.tick(), 60000));
    for (const t of timers) t.unref?.();
  }

  // What needs the person: approvals, things waiting for an answer, the task boards.
  const inbox = () => {
    const approvals = edits.list({ state: 'pending' }).map((e) => {
      const s = editSummary(e);
      return { id: s.id, roomId: s.roomId, roomTitle: s.roomTitle, agent: s.agent.name, folder: s.folder, files: s.files, state: s.state, createdAt: s.createdAt };
    });
    const waiting = library
      .list()
      .filter((s) => s.status === 'waiting')
      .slice(0, 20)
      .map((s) => ({ kind: 'session', id: s.id, title: s.title, source: s.source, waitingFor: s.waitingFor, since: s.lastActivityAt }));
    const tasks = [];
    const dayAgo = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    for (const r of store.listRooms()) {
      for (const id of runner.status(r.id).waiting) {
        const full = store.getRoom(r.id);
        const m = full?.messages.find((x) => x.requestId === id);
        waiting.push({ kind: 'room', id, roomId: r.id, title: r.title, waitingFor: m ? `${m.author.name}의 답을 붙여 넣어 주세요` : '', since: m?.createdAt || r.updatedAt });
      }
      for (const t of r.tasks || []) {
        if (t.state !== 'done' || t.updatedAt > dayAgo) {
          tasks.push({ roomId: r.id, roomTitle: r.title, id: t.id, title: t.title, owner: t.owner, state: t.state, ...(t.failed ? { failed: true } : {}), updatedAt: t.updatedAt });
        }
      }
    }
    tasks.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    return { approvals, waiting, tasks: tasks.slice(0, 50) };
  };
  // One answer to a file change, from this window, the same Wi-Fi or a phone over the hub (by).
  const decideEdit = (id, decision, by = null) => {
    const before = edits.get(id);
    if (!before) throw Object.assign(new Error('허락 요청을 찾지 못했어요'), { status: 404 });
    let e;
    try {
      e = edits.decide(id, decision, allowedFolder(workPrefs(store.getSettings()), before.folder), by);
    } catch (err) {
      runner.editDecided(edits.get(id));
      throw err;
    }
    runner.editDecided(e);
    const n = e.files.length;
    const text = { applied: `${e.agent.name}의 제안대로 파일 ${n}개를 고쳤어요.`, rejected: `${e.agent.name}의 파일 수정 제안을 거절했어요. 파일은 그대로예요.`, reverted: `고쳤던 파일 ${n}개를 원래대로 되돌렸어요.` }[e.state];
    if (text && store.getRoom(e.roomId)) runner.addSystemMessage(e.roomId, text, '실제 작업 모드');
    return e;
  };
  // 내 차례 and approvals for the owner's phone over the hub (Figma v0.3.0 39-1, M22).
  const hubInbox = new HubInbox({ sync, edits, inbox, decide: decideEdit, phoneOn: () => notifier.prefs().phone });

  // Jobs cut off by the last shutdown can be resumed from the room.
  runner.recover();

  const send = (res, status, body) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(body));
  };

  const readBody = (req, limit = 300 * 1024 * 1024) =>
    new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on('data', (c) => {
        size += c.length;
        if (size > limit) {
          reject(new Error('body too large'));
          req.destroy();
        } else chunks.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });
  const readJson = async (req) => {
    const buf = await readBody(req, 30 * 1024 * 1024); // room for a few pasted pictures
    return buf.length ? JSON.parse(buf.toString('utf8')) : {};
  };

  // Fire-and-forget a long-running room task; errors surface as system messages.
  const background = (roomId, promise) =>
    promise.catch((err) => runner.addSystemMessage(roomId, `오류: ${err.message}`));

  const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
  const serveStatic = (res, urlPath) => {
    const pub = path.join(__dirname, 'public');
    const file = path.join(pub, urlPath === '/' ? 'index.html' : path.normalize(urlPath));
    if (!file.startsWith(pub + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404).end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': (MIME[path.extname(file)] || 'application/octet-stream') + '; charset=utf-8' });
    fs.createReadStream(file).pipe(res);
  };

  async function route(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    const m = (re) => p.match(re);
    let g;

    if (!p.startsWith('/api/')) return serveStatic(res, p);

    // ---- 방 주소 (Figma v0.3.0 22–23): keys, outside link, log ----
    const keyAddress = (k, secret) => {
      if (k.where === 'outside') return { url: `${outside.publicBase()}/mcp/k/${secret}` };
      const port = req.socket.localPort;
      return { url: `http://127.0.0.1:${port}/mcp/r/${k.roomId}`, urlWithKey: `http://127.0.0.1:${port}/mcp/k/${secret}` };
    };
    if ((g = m(/^\/api\/rooms\/([\w-]+)\/keys$/))) {
      const room = store.getRoom(g[1]);
      if (!room) return send(res, 404, { error: 'room not found' });
      if (req.method === 'GET') return send(res, 200, { keys: roomKeys.list(room.id), outside: outside.info() });
      if (req.method === 'POST') {
        const body = await readJson(req);
        const scope = SCOPES.includes(body.scope) ? body.scope : 'recent';
        const msgs = (room.messages || []).filter((x) => !x.error && x.kind !== 'manual' && x.kind !== 'skill');
        const all = room.messages || [];
        const afterId = scope === 'all' || !all.length ? null : scope === 'new' ? all.at(-1).id : msgs.length > RECENT_LIMIT ? msgs[msgs.length - RECENT_LIMIT - 1].id : null;
        try {
          const { key, secret } = roomKeys.create({ roomId: room.id, name: body.name, where: body.where, perm: body.perm, scope, days: Number(body.days || 7), afterId });
          runner.addSystemMessage(room.id, `${key.name} 방 주소를 만들었어요 · ${key.perm === 'write' ? '읽고 쓰기' : '읽기만'} · ${key.where === 'outside' ? '바깥' : '내 컴퓨터'} · ${Math.round((Date.parse(key.expiresAt) - Date.parse(key.createdAt)) / 86400e3)}일 동안`, '방 주소');
          return send(res, 201, { key, secret, ...keyAddress(key, secret) });
        } catch (err) {
          return send(res, 400, { error: err.message });
        }
      }
    }
    if (p === '/api/roomkeys' && req.method === 'GET') {
      const titles = Object.fromEntries(store.listRooms().map((r) => [r.id, r.title]));
      const withTitle = (x) => ({ ...x, roomTitle: titles[x.roomId] || '(지운 방)' });
      return send(res, 200, { keys: roomKeys.list().map(withTitle), log: roomKeys.log(100).map(withTitle), outside: outside.info() });
    }
    if (p === '/api/roomkeys/revoke-all' && req.method === 'POST') {
      const body = await readJson(req);
      const n = roomKeys.revokeAll(body.roomId || null);
      return send(res, 200, { revoked: n });
    }
    if ((g = m(/^\/api\/roomkeys\/(rk_[\w]+)$/))) {
      const k = roomKeys.list().find((x) => x.id === g[1]);
      if (!k) return send(res, 404, { error: '이미 끊었거나 없는 키예요' });
      if (req.method === 'PATCH') {
        const body = await readJson(req);
        const v = roomKeys.update(k.id, { paused: !!body.paused });
        runner.addSystemMessage(k.roomId, `${k.name} 방 주소를 ${v.paused ? '멈췄어요' : '다시 켰어요'}`, '방 주소');
        return send(res, 200, v);
      }
      if (req.method === 'DELETE') {
        roomKeys.revoke(k.id);
        runner.addSystemMessage(k.roomId, `${k.name} 연결을 끊었어요`, '방 주소');
        return send(res, 200, { ok: true });
      }
    }
    if (p === '/api/roomkeys/outside') {
      if (req.method === 'GET') return send(res, 200, outside.info());
      if (req.method === 'PUT') {
        const body = await readJson(req);
        const patch = {};
        if (typeof body.enabled === 'boolean') patch.enabled = body.enabled;
        if (body.relay !== undefined) {
          try {
            patch.relay = body.relay ? checkRelay(body.relay) : '';
          } catch (err) {
            return send(res, 400, { error: err.message });
          }
        }
        roomKeys.setOutside(patch);
        if (outsideLive) outside.start();
        return send(res, 200, outside.info());
      }
    }

    // Host / Origin / Sec-Fetch-Site / access-token checks for every request
    // (API and pages) happen before routing, in makeGuard (src/security.js):
    // other websites can't call the API (CSRF, e.g. logging the app into an
    // attacker's sync account) and DNS-rebinding hosts are refused.

    // ---- providers & settings ----
    if (p === '/api/providers' && req.method === 'GET') return send(res, 200, providerInfo(store.getSettings()));
    if ((g = m(/^\/api\/providers\/([\w-]+)\/models$/))) {
      try {
        return send(res, 200, { models: await listModels(g[1], store.getSettings()) });
      } catch (err) {
        return send(res, 200, { models: [], error: err.message });
      }
    }
    // AI 연결 도우미: status + recommendations, and a one-shot connection test.
    if (p === '/api/setup' && req.method === 'GET') {
      if (url.searchParams.has('fresh')) {
        forgetProbe(); // "다시 확인"
        forgetAccountProbe();
        forgetAntigravityProbe();
      }
      const items = (await setupStatus(store.getSettings(), { home })).map((i) => (accounts[i.id] ? { ...i, login: accounts[i.id].loginState() } : i));
      return send(res, 200, recommend(items, url.searchParams.get('need') || 'free'));
    }
    if ((g = m(/^\/api\/providers\/([\w-]+)\/test$/)) && req.method === 'POST') {
      const body = await readJson(req);
      const started = Date.now();
      try {
        const reply = await Promise.race([
          (chatFn || providerChat)(
            g[1],
            { model: body.model || '', system: '연결 테스트입니다. 아주 짧게 답하세요.', messages: [{ role: 'user', content: '한 문장으로 인사해 주세요.' }] },
            store.getSettings(),
          ),
          new Promise((_, rej) => setTimeout(() => rej(new Error('90초 안에 응답이 없어요')), 90000).unref()),
        ]);
        return send(res, 200, { ok: true, reply: String(reply).trim().slice(0, 300), ms: Date.now() - started });
      } catch (err) {
        return send(res, 200, { ok: false, error: err.message });
      }
    }
    // ---- account logins: Claude Code, Codex (Figma v0.3.0 28–29, phone M14) ----
    const am = p.match(/^\/api\/accounts\/(claude-cli|codex-cli)(\/login|\/login\/code|\/logout)?$/);
    if (am) {
      const acct = accounts[am[1]];
      const sub = am[2] || '';
      try {
        if (!sub && req.method === 'GET') return send(res, 200, await acct.details());
        if (!sub && req.method === 'PUT') return send(res, 200, acct.setPrefs(await readJson(req)));
        if (sub === '/login' && req.method === 'GET') return send(res, 200, acct.loginState());
        if (sub === '/login' && req.method === 'POST') return send(res, 200, acct.startLogin(await readJson(req).catch(() => ({}))));
        if (sub === '/login' && req.method === 'DELETE') {
          acct.cancelLogin();
          return send(res, 200, acct.loginState());
        }
        if (sub === '/login/code' && req.method === 'POST') return send(res, 200, acct.submitCode((await readJson(req)).code));
        if (sub === '/logout' && req.method === 'POST') {
          await acct.logout();
          return send(res, 200, { ok: true });
        }
      } catch (err) {
        return send(res, err.status || 500, { error: err.message });
      }
    }
    // ---- account logins (Figma v0.3.0 30–31) ----
    if (p === '/api/accounts/muse-cli' && req.method === 'GET') return send(res, 200, await muse.details());
    if (p === '/api/accounts/muse-cli' && req.method === 'PUT') return send(res, 200, muse.setPrefs(await readJson(req)));
    if (p === '/api/accounts/muse-cli/login' && req.method === 'GET') return send(res, 200, muse.loginState());
    if (p === '/api/accounts/muse-cli/login' && req.method === 'POST') return send(res, 200, muse.startLogin());
    if (p === '/api/accounts/muse-cli/login' && req.method === 'DELETE') {
      muse.cancelLogin();
      return send(res, 200, muse.loginState());
    }
    if (p === '/api/accounts/muse-cli/logout' && req.method === 'POST') {
      try {
        await muse.logout();
        return send(res, 200, { ok: true });
      } catch (err) {
        return send(res, 500, { error: err.message });
      }
    }
    if (p === '/api/settings' && req.method === 'GET') {
      const s = store.getSettings();
      const out = {};
      for (const k of SETTING_KEYS) {
        const v = s[k] || (k === 'CUSTOM_SOURCES' ? [] : '');
        out[k] = SECRET_KEYS.includes(k) ? (v ? '•••' + v.slice(-4) : '') : v;
        out[k + '_fromEnv'] = !v && !!process.env[k];
      }
      return send(res, 200, out);
    }
    if (p === '/api/settings' && req.method === 'PUT') {
      const body = await readJson(req);
      const patch = {};
      for (const k of SETTING_KEYS) if (k in body && !String(body[k]).startsWith('•••')) patch[k] = body[k];
      if ('CUSTOM_SOURCES' in patch) {
        if (!Array.isArray(patch.CUSTOM_SOURCES)) return send(res, 400, { error: 'CUSTOM_SOURCES must be an array' });
        patch.CUSTOM_SOURCES = patch.CUSTOM_SOURCES.filter((c) => c && typeof c.path === 'string' && c.path.trim())
          .map((c) => ({ label: String(c.label || '').trim(), path: c.path.trim() }));
        if (!patch.CUSTOM_SOURCES.length) patch.CUSTOM_SOURCES = null;
      }
      store.saveSettings(patch);
      return send(res, 200, { ok: true });
    }

    // ---- 지침 (Figma v0.3.0 26): 내 기본 지침 + AI별 기본 지침, shared settings that sync ----
    if (p === '/api/instructions' && req.method === 'GET') {
      const s = store.getSettings();
      const map = parseAiInstructions(s.AI_INSTRUCTIONS);
      // Every AI the person can meet: connected now, already in a room, or with saved 지침.
      const ais = new Map();
      const add = (name, via) => {
        const k = name.toLowerCase();
        const cur = ais.get(k) || { name, via: [], connected: false, rooms: 0 };
        if (via && !cur.via.includes(via)) cur.via.push(via);
        ais.set(k, cur);
        return cur;
      };
      for (const a of await runner.available().catch(() => [])) add(llmNameOf({ provider: a.id, name: a.name }), a.name).connected = true;
      for (const r of store.listRooms()) {
        for (const llm of new Set((r.participants || []).filter((x) => x.provider !== 'mock').map((x) => x.llm || llmNameOf(x)))) add(llm).rooms++;
      }
      for (const name of Object.keys(map)) add(name);
      const list = [...ais.values()].map((a) => ({ ...a, text: map[Object.keys(map).find((k) => k.toLowerCase() === a.name.toLowerCase())] || '' }));
      list.sort((a, b) => Number(b.connected) - Number(a.connected) || Number(!!b.text) - Number(!!a.text) || a.name.localeCompare(b.name));
      return send(res, 200, { global: s.INSTRUCTIONS || '', ais: list, max: { global: INSTRUCTIONS_MAX, ai: AI_INSTRUCTIONS_MAX } });
    }
    if (p === '/api/instructions' && req.method === 'PUT') {
      // { global?: string, ai?: { "Claude": "…" | "" } } — "" removes that AI's 지침.
      const body = await readJson(req);
      const patch = {};
      if (body.global !== undefined) patch.INSTRUCTIONS = cleanRules(body.global, INSTRUCTIONS_MAX) || null;
      if (body.ai && typeof body.ai === 'object' && !Array.isArray(body.ai)) {
        const map = parseAiInstructions(store.getSettings().AI_INSTRUCTIONS);
        for (const [name, text] of Object.entries(body.ai)) {
          const n = String(name).trim().slice(0, 40);
          if (!n) continue;
          for (const k of Object.keys(map)) if (k.toLowerCase() === n.toLowerCase()) delete map[k];
          if (cleanRules(text, AI_INSTRUCTIONS_MAX)) map[n] = text;
        }
        patch.AI_INSTRUCTIONS = serializeAiInstructions(map);
      }
      if (Object.keys(patch).length) store.saveSettings(patch);
      return send(res, 200, { ok: true });
    }

    // ---- app-wide events, inbox, notifications ----
    if (p === '/api/events' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      res.write(`event: hello\ndata: {}\n\n`);
      eventClients.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 25000);
      req.on('close', () => {
        clearInterval(ping);
        eventClients.delete(res);
      });
      return;
    }
    if (p === '/api/inbox' && req.method === 'GET') return send(res, 200, inbox());
    if (p === '/api/notifications' && req.method === 'GET') return send(res, 200, notifier.list(url.searchParams.get('since')));
    if (p === '/api/notify' && req.method === 'GET') return send(res, 200, notifier.prefs());
    if (p === '/api/notify' && req.method === 'PUT') {
      try {
        return send(res, 200, notifier.setPrefs(await readJson(req)));
      } catch (err) {
        return send(res, 400, { error: err.message });
      }
    }
    if (p === '/api/notify/test' && req.method === 'POST') {
      return send(res, 200, notifier.notify({ kind: 'test', title: '알림이 잘 와요', body: 'LLM Control Center 알림 시험이에요', test: true }));
    }

    // ---- 실제 작업 모드 ----
    if (p === '/api/work' && req.method === 'GET') {
      const w = workPrefs(store.getSettings());
      return send(res, 200, { ...w, folders: w.folders.map((f) => ({ ...f, exists: fs.existsSync(f.path) })) });
    }
    if (p === '/api/work' && req.method === 'PUT') {
      const body = await readJson(req);
      const w = workPrefs(store.getSettings());
      if (typeof body.enabled === 'boolean') w.enabled = body.enabled;
      store.saveSettings({ WORK: w });
      return send(res, 200, w);
    }
    if (p === '/api/work/folders' && (req.method === 'POST' || req.method === 'DELETE')) {
      const body = await readJson(req);
      const w = workPrefs(store.getSettings());
      if (req.method === 'DELETE') {
        w.folders = w.folders.filter((f) => f.path !== body.path);
      } else {
        let real;
        try {
          real = checkFolder(body.path, { home });
        } catch (err) {
          return send(res, 400, { error: err.message });
        }
        const write = body.write !== false;
        const existing = w.folders.find((f) => f.path === real);
        if (existing) existing.write = write;
        else w.folders.push({ path: real, write, addedAt: new Date().toISOString() });
        if (body.enable) w.enabled = true;
      }
      store.saveSettings({ WORK: w });
      return send(res, 200, w);
    }
    if (p === '/api/approvals' && req.method === 'GET') {
      const list = edits.list({ roomId: url.searchParams.get('roomId') || undefined, state: url.searchParams.get('state') || undefined });
      return send(res, 200, list.map(editSummary));
    }
    if ((g = m(/^\/api\/approvals\/(e_[0-9a-f]{12})$/))) {
      if (req.method === 'GET') {
        const e = edits.get(g[1]);
        if (e && url.searchParams.get('view') === 'diff') return send(res, 200, { files: editDiff(e) });
        return e ? send(res, 200, { ...editSummary(e), files: e.files.map((f) => ({ ...f, created: f.before == null })) }) : send(res, 404, { error: 'not found' });
      }
      if (req.method === 'POST') {
        const body = await readJson(req);
        try {
          return send(res, 200, editSummary(decideEdit(g[1], body.decision)));
        } catch (err) {
          const after = edits.get(g[1]);
          return send(res, err.status || (after?.state === 'conflict' ? 409 : 400), { error: err.message, ...(after ? { approval: editSummary(after) } : {}) });
        }
      }
    }

    // ---- skills (스킬 보관함) ----
    if (p === '/api/skills' && req.method === 'GET') return send(res, 200, { skills: skills.list(), targets: TARGETS.map(({ dir, ...t }) => t), packs: PACKS.map(({ items, bundled, ...pk }) => ({ ...pk, count: (items || bundled).length })) });
    if (p === '/api/skills' && req.method === 'POST') {
      // Several at once from the import dialog, or one written by hand.
      const body = await readJson(req);
      const list = Array.isArray(body.items) ? body.items : [body];
      try {
        const added = list.slice(0, 50).map((it) => skills.add({ ...it, source: it.source || { kind: 'manual', ref: '직접 씀' } }));
        return send(res, 201, { added });
      } catch (e) {
        return send(res, 400, { error: e.message });
      }
    }
    if (p === '/api/skills/find' && req.method === 'POST') {
      const body = await readJson(req);
      try {
        if (body.from === 'local') {
          const found = skills.scanLocal();
          return send(res, 200, { total: found.length, skills: found });
        }
        if (body.from === 'github') return send(res, 200, await findGithubSkills(body.url, skillFetch ? { fetchImpl: skillFetch } : {}));
        if (body.from === 'pack') {
          const found = await packSkills(String(body.pack || ''), skillFetch ? { fetchImpl: skillFetch } : {});
          return send(res, 200, { total: found.length, skills: found });
        }
        return send(res, 400, { error: 'from은 local, github, pack 중 하나예요' });
      } catch (e) {
        return send(res, 400, { error: e.message });
      }
    }
    if ((g = m(/^\/api\/skills\/(sk_[0-9a-f]+)$/))) {
      if (req.method === 'GET') {
        const s = skills.get(g[1]);
        return s ? send(res, 200, s) : send(res, 404, { error: 'skill not found' });
      }
      if (req.method === 'PATCH') {
        try {
          const s = skills.update(g[1], await readJson(req));
          return s ? send(res, 200, s) : send(res, 404, { error: 'skill not found' });
        } catch (e) {
          return send(res, 400, { error: e.message });
        }
      }
      if (req.method === 'DELETE') return skills.remove(g[1]) ? send(res, 200, { ok: true }) : send(res, 404, { error: 'skill not found' });
    }

    // ---- rooms ----
    if (p === '/api/rooms' && req.method === 'GET') return send(res, 200, store.listRooms());
    if (p === '/api/rooms' && req.method === 'POST') {
      const room = store.saveRoom(makeRoom(await readJson(req)));
      return send(res, 201, (await runner.syncParticipants(room.id)) || room);
    }
    if ((g = m(/^\/api\/rooms\/([\w-]+)$/))) {
      let room = store.getRoom(g[1]);
      if (!room) return send(res, 404, { error: 'room not found' });
      if (req.method === 'GET') {
        if (!runner.status(room.id).running) room = (await runner.syncParticipants(room.id)) || room;
        return send(res, 200, { ...room, status: runner.status(room.id), context: contextInfo(room) });
      }
      if (req.method === 'DELETE') {
        runner.stop(room.id);
        store.deleteRoom(room.id);
        roomKeys.revokeAll(room.id); // its 방 주소 keys stop working with it
        return send(res, 200, { ok: true });
      }
      if (req.method === 'PATCH') {
        const body = await readJson(req);
        if (body.title !== undefined) room.title = body.title;
        if (body.topic !== undefined) room.topic = body.topic;
        const rulesNote = [];
        if (body.rules !== undefined && cleanRules(body.rules, RULES_MAX) !== (room.rules || '')) {
          room.rules = cleanRules(body.rules, RULES_MAX);
          rulesNote.push('방 규칙');
        }
        if (body.leadRules !== undefined && cleanRules(body.leadRules, LEAD_RULES_MAX) !== (room.leadRules || '')) {
          room.leadRules = cleanRules(body.leadRules, LEAD_RULES_MAX);
          rulesNote.push('진행 지침');
        }
        // 내 기본 지침 in this room: follow all / drop some lines / off; AI별 기본 지침 on or off.
        if (INSTRUCTION_MODES.includes(body.instructionsMode)) {
          if (body.instructionsMode === 'follow') delete room.instructionsMode;
          else room.instructionsMode = body.instructionsMode;
        }
        if (body.instructionsSkip !== undefined) {
          const skip = cleanInstructionSkip(body.instructionsSkip);
          if (skip.length) room.instructionsSkip = skip;
          else delete room.instructionsSkip;
        }
        if (typeof body.aiInstructions === 'boolean') {
          if (body.aiInstructions) delete room.aiInstructions;
          else room.aiInstructions = false;
        }
        if (Array.isArray(body.participants)) room.participants = body.participants.map(makeParticipant);
        // 이 방에서 쓸 스킬: { skillId: true|false } overrides the library; null = follow it.
        if (body.skills === null) delete room.skills;
        else if (body.skills && typeof body.skills === 'object') {
          room.skills = Object.fromEntries(Object.entries(body.skills).filter(([k, v]) => /^sk_[0-9a-f]+$/.test(k) && typeof v === 'boolean'));
        }
        if (['lead', 'compare', 'all'].includes(body.mode)) room.mode = body.mode;
        if (typeof body.autoParticipants === 'boolean') room.autoParticipants = body.autoParticipants;
        if (body.leadId !== undefined) room.leadId = body.leadId || null;
        if (body.coLeadId !== undefined) room.coLeadId = body.coLeadId && body.coLeadId !== room.leadId ? body.coLeadId : null;
        if (body.askFor !== undefined) room.askFor = cleanAskFor(body.askFor);
        if (typeof body.handoff === 'boolean') room.handoff = body.handoff;
        if (body.respondWhen === 'always' || body.respondWhen === 'mention') room.respondWhen = body.respondWhen;
        if (typeof body.numberCheck === 'boolean') room.numberCheck = body.numberCheck;
        if (typeof body.coverageCheck === 'boolean') room.coverageCheck = body.coverageCheck;
        if (body.followUpRounds !== undefined) room.followUpRounds = Math.max(0, Math.min(10, Number(body.followUpRounds) || 0));
        if (body.clearMessages) room.messages = [];
        // 이어가기 제안 "나중에" (this room only), and 보관 풀기 for a room that was continued.
        if (typeof body.continueDismissed === 'boolean') room.continueDismissed = body.continueDismissed;
        if (body.archived === false && room.archived) {
          delete room.archived;
          delete room.archivedAt;
        }
        if (body.workFolder !== undefined) {
          if (!body.workFolder) delete room.workFolder;
          else if (!allowedFolder(workPrefs(store.getSettings()), body.workFolder)) return send(res, 400, { error: '설정 > 실제 작업 모드에서 허락한 폴더만 고를 수 있어요' });
          else room.workFolder = body.workFolder;
        }
        store.saveRoom(room);
        // A note only helps once the conversation has started; an empty room keeps its empty state.
        if (rulesNote.length && room.messages.length) {
          const what = rulesNote.join('과 ');
          const empty = rulesNote.every((k) => !(k === '방 규칙' ? room.rules : room.leadRules));
          runner.addSystemMessage(room.id, empty ? `${what}을 비웠어요.` : `${what}을 바꿨어요. 다음 답부터 ${rulesNote.includes('방 규칙') ? '모든 AI가' : '진행 담당이'} 따라요.`);
        }
        return send(res, 200, store.getRoom(room.id) || room);
      }
    }
    // ---- AI 상태 탭, 승인 카드, 맡을 AI 없음, 다시 부르기 (Figma v0.3.0 18·20) ----
    if ((g = m(/^\/api\/rooms\/([\w-]+)\/ai-status$/)) && req.method === 'GET') {
      const room = store.getRoom(g[1]);
      if (!room) return send(res, 404, { error: 'room not found' });
      return send(res, 200, aiStatus(room, runner.live(room.id), store.getSettings()));
    }
    if ((g = m(/^\/api\/rooms\/([\w-]+)\/(approval|no-owner|nudge)$/)) && req.method === 'POST') {
      const [, id, action] = g;
      const room = store.getRoom(id);
      if (!room) return send(res, 404, { error: 'room not found' });
      const body = await readJson(req);
      try {
        if (action === 'approval') {
          if (!['approve', 'reject'].includes(body.decision)) return send(res, 400, { error: 'decision은 approve 또는 reject예요' });
          const { message, agentId } = runner.decideApproval(id, String(body.messageId || ''), body.decision);
          inboxChanged();
          // The AI that asked hears the answer and carries on (or suggests another way).
          if (!runner.status(id).running && room.participants.some((p) => p.id === agentId && p.enabled)) background(id, runner.respond(id, [agentId]));
          return send(res, 200, message);
        }
        if (action === 'no-owner') {
          if (!['mine', 'connect'].includes(body.choice)) return send(res, 400, { error: 'choice는 mine 또는 connect예요' });
          return send(res, 200, runner.resolveNoOwner(id, String(body.messageId || ''), body.choice));
        }
        // nudge: call a quiet AI again. A copy & paste turn is re-sent (webhook) and
        // re-announced; otherwise the AI takes a fresh turn.
        const agent = room.participants.find((p) => p.id === body.agentId && p.enabled);
        if (!agent) return send(res, 404, { error: '이 방에서 켜져 있는 AI가 아니에요' });
        const wait = [...runner.waiting].find(([, w]) => w.roomId === id && w.agentId === agent.id);
        if (wait) {
          const card = room.messages.find((x) => x.requestId === wait[0]);
          runner.onManual?.({ roomId: id, room, agent, requestId: wait[0], prompt: card?.prompt || '' });
          notifier.notify({ kind: 'waiting', title: `${subj(agent.name)} 내 답을 기다려요`, body: room.title, roomId: id, key: `nudge:${wait[0]}:${Date.now()}` });
          return send(res, 202, { resent: true });
        }
        if (runner.status(id).running) return send(res, 409, { error: 'AI들이 대화 중이에요. 끝난 뒤 다시 불러 주세요.' });
        background(id, runner.respond(id, [agent.id]));
        return send(res, 202, { ok: true });
      } catch (err) {
        return send(res, err.status || 400, { error: err.message });
      }
    }

    // ---- 새 글 알리는 방법: copy & paste AIs' webhook / polling (Figma v0.3.0 21) ----
    if (p === '/api/hooks' && req.method === 'GET') {
      // Every copy & paste AI that appears in a room, with its delivery settings.
      const seen = new Map();
      for (const meta of store.listRooms()) {
        for (const q of store.getRoom(meta.id)?.participants || []) {
          if (q.provider !== 'manual') continue;
          const key = hookKey(q);
          if (key && !seen.has(key)) seen.set(key, { key, name: q.llm || q.name });
        }
      }
      for (const key of Object.keys(store.getSettings().HOOKS || {})) if (!seen.has(key)) seen.set(key, { key, name: key });
      return send(res, 200, [...seen.values()].map((x) => ({ ...x, ...hookPrefs(store.getSettings(), x.key), pollMinutes: POLL_MINUTES })));
    }
    if ((g = m(/^\/api\/hooks\/([^/]+)$/)) && req.method === 'PUT') {
      const key = decodeURIComponent(g[1]).toLowerCase();
      const body = await readJson(req);
      const patch = {};
      for (const k of ['mode', 'url', 'fallback']) if (body[k] !== undefined) patch[k] = body[k];
      try {
        return send(res, 200, { key, ...saveHook(store, key, patch) });
      } catch (err) {
        return send(res, 400, { error: err.message });
      }
    }
    if ((g = m(/^\/api\/hooks\/([^/]+)\/test$/)) && req.method === 'POST') {
      const key = decodeURIComponent(g[1]).toLowerCase();
      const h = hookPrefs(store.getSettings(), key);
      if (!h.url) return send(res, 400, { error: '웹훅 주소를 먼저 넣어 주세요' });
      const r = await postHook(hookFetch, h.url, { type: 'test', ai: key, at: new Date().toISOString() });
      const lastTest = { at: new Date().toISOString(), ok: r.ok, ms: r.ms, ...(r.error ? { error: r.error } : {}) };
      saveHook(store, key, { lastTest, ...(r.ok ? { fails: 0 } : {}) });
      return send(res, 200, lastTest);
    }
    if (p === '/api/hooks/pending' && req.method === 'GET') {
      // For AIs that check in every few minutes: the turns waiting for them right now.
      const key = String(url.searchParams.get('ai') || '').toLowerCase();
      if (!key) return send(res, 400, { error: 'ai=이름 이 필요해요' });
      saveHook(store, key, { lastPollAt: new Date().toISOString() });
      const out = [];
      for (const [requestId, w] of runner.waiting) {
        const room = store.getRoom(w.roomId);
        const agent = room?.participants.find((q) => q.id === w.agentId);
        if (!agent || hookKey(agent) !== key) continue;
        agent.lastSeenAt = new Date().toISOString();
        store.saveRoom(room);
        const card = room.messages.find((x) => x.requestId === requestId);
        out.push({ requestId, room: { id: room.id, title: room.title }, ai: agent.name, since: w.since, prompt: card?.prompt || '' });
      }
      return send(res, 200, { pending: out, reply: { method: 'POST', path: '/api/hooks/reply' } });
    }
    if (p === '/api/hooks/reply' && req.method === 'POST') {
      const body = await readJson(req);
      const reply = String(body.reply ?? '').trim();
      if (!reply) return send(res, 400, { error: '답이 비어 있어요' });
      if (!runner.answerManual(String(body.requestId || ''), reply)) return send(res, 404, { error: '이미 답했거나 기다리는 요청이 아니에요' });
      return send(res, 200, { ok: true });
    }

    // AI draft of room rules from the title, topic and first request. Not saved.
    if ((g = m(/^\/api\/rooms\/([\w-]+)\/rules\/draft$/)) && req.method === 'POST') {
      const room = store.getRoom(g[1]);
      if (!room) return send(res, 404, { error: 'room not found' });
      try {
        return send(res, 200, { draft: await draftRules(room, (provider, r) => (chatFn || providerChat)(provider, r, store.getSettings())) });
      } catch (e) {
        return send(res, 400, { error: e.message });
      }
    }
    // 긴 방 요약해서 새 방으로 이어가기 (Figma v0.3.0 24–25). The draft is not saved;
    // the person edits it, then /continue makes the new room and archives this one.
    if ((g = m(/^\/api\/rooms\/([\w-]+)\/continue(\/draft)?$/)) && req.method === 'POST') {
      const room = store.getRoom(g[1]);
      if (!room) return send(res, 404, { error: 'room not found' });
      const body = await readJson(req);
      if (g[2]) {
        const chatOne = (provider, r) =>
          Promise.race([
            (chatFn || providerChat)(provider, r, store.getSettings()),
            new Promise((_, rej) => setTimeout(() => rej(new Error('90초 안에 답하지 않았어요')), SUMMARY_TIMEOUT_MS).unref()),
          ]);
        try {
          const out = await draftSummary(room, chatOne, {
            by: body.by ? String(body.by) : undefined,
            onProgress: (p) => runner._emit(room.id, 'summary-progress', p),
          });
          return send(res, 200, out);
        } catch (e) {
          return send(res, 400, { error: e.message });
        }
      }
      if (runner.status(room.id).running) return send(res, 409, { error: 'AI들이 대화 중이에요. 멈춘 뒤 이어가 주세요.' });
      try {
        const { room: old, next } = continueRoom(room, { title: body.title, summary: body.summary, carry: body.carry, by: body.by });
        store.saveRoom(next);
        store.saveRoom(old);
        runner._emit(old.id, 'message', old.messages[old.messages.length - 1]);
        runner._emit(old.id, 'room', { archived: true, continuedTo: old.continuedTo });
        return send(res, 201, (await runner.syncParticipants(next.id)) || next);
      } catch (e) {
        return send(res, e.status || 400, { error: e.message });
      }
    }
    if ((g = m(/^\/api\/rooms\/([\w-]+)\/tasks$/)) && req.method === 'GET') {
      const room = store.getRoom(g[1]);
      return room ? send(res, 200, room.tasks || []) : send(res, 404, { error: 'room not found' });
    }
    if ((g = m(/^\/api\/rooms\/([\w-]+)\/events$/))) {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      res.write(`event: status\ndata: ${JSON.stringify(runner.status(g[1]))}\n\n`);
      if (!sseClients.has(g[1])) sseClients.set(g[1], new Set());
      sseClients.get(g[1]).add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 25000);
      req.on('close', () => {
        clearInterval(ping);
        sseClients.get(g[1])?.delete(res);
      });
      return;
    }
    // 다른 AI에게 검토 요청 (Figma v0.3.0 38)
    if ((g = m(/^\/api\/rooms\/([\w-]+)\/review(?:\/(m_\w+))?$/)) && req.method === 'POST') {
      if (!store.getRoom(g[1])) return send(res, 404, { error: 'room not found' });
      const body = await readJson(req);
      try {
        const { ask, run } = g[2] ? runner.settleReview(g[1], g[2], body.choice) : runner.requestReview(g[1], body);
        background(g[1], run);
        return send(res, 202, { ok: true, ...(ask ? { ask } : {}) });
      } catch (err) {
        return send(res, err.status || 400, { error: err.message });
      }
    }

    if ((g = m(/^\/api\/rooms\/([\w-]+)\/(messages|respond|auto|stop|synthesize|paste|resume|debate)$/)) && req.method === 'POST') {
      const [, id, action] = g;
      const room = store.getRoom(id);
      if (!room) return send(res, 404, { error: 'room not found' });
      const body = await readJson(req);
      const busy = runner.status(id).running;
      if (action === 'stop') return send(res, 200, { stopped: runner.stop(id) });
      if (action === 'paste') {
        // Reply pasted from an app (Pickle, Muse, ChatGPT app…), or skip with reply:null.
        const reply = body.reply == null ? null : String(body.reply).trim();
        if (reply === '') return send(res, 400, { error: '붙여 넣은 답이 비어 있어요' });
        const w = runner.waiting.get(String(body.requestId || ''));
        if (!w || w.roomId !== id) return send(res, 404, { error: '이미 답했거나 기다리는 요청이 아니에요' });
        runner.answerManual(String(body.requestId), reply);
        return send(res, 200, { ok: true });
      }
      if (busy) return send(res, 409, { error: 'AI들이 대화 중입니다. 멈춘 뒤 다시 시도하세요.' });
      if (room.archived) return send(res, 409, { error: '보관한 방이라 새 글을 쓸 수 없어요. 이어간 새 방에서 이어가거나 보관을 풀어 주세요.' });
      if (action === 'messages') {
        const content = String(body.content || '').trim();
        // Pasted pictures arrive as data URLs and are stored as files.
        const images = [];
        for (const d of (Array.isArray(body.images) ? body.images : []).slice(0, 4)) {
          const mm = /^data:(image\/[\w+.-]+);base64,(.+)$/s.exec(String(d));
          if (!mm) return send(res, 400, { error: '사진 형식을 읽지 못했어요' });
          const buf = Buffer.from(mm[2], 'base64');
          if (buf.length > 5 * 1024 * 1024) return send(res, 413, { error: '사진은 한 장에 5MB까지 붙일 수 있어요' });
          try {
            images.push(store.saveImage(buf, mm[1]));
          } catch (err) {
            return send(res, 400, { error: err.message });
          }
        }
        if (!content && !images.length) return send(res, 400, { error: 'empty message' });
        // @이름 → 그 AI만, 진행 담당 모드 → 진행 담당이 나눠 맡김, 아니면 모두 차례로.
        const { msg, run } = await runner.handleHuman(id, content || '(사진)', { respond: body.respond === 'none' ? 'none' : 'auto', images });
        background(id, run);
        return send(res, 201, msg);
      }
      if (action === 'respond') {
        background(id, runner.respond(id, body.agentIds));
        return send(res, 202, { ok: true });
      }
      if (action === 'debate') {
        // { topic, rounds?, sides?: "찬성, 반대" | [..], judgeId?, debaterIds? }
        let run;
        try {
          run = runner.debate(id, body);
        } catch (err) {
          return send(res, 400, { error: err.message });
        }
        background(id, run);
        return send(res, 202, { ok: true });
      }
      if (action === 'resume') {
        try {
          background(id, runner.resume(id));
        } catch (err) {
          return send(res, 400, { error: err.message });
        }
        return send(res, 202, { ok: true });
      }
      if (action === 'synthesize') {
        const group = String(body.group || '');
        if (!room.messages.some((x) => x.group === group)) return send(res, 400, { error: '비교할 답을 찾지 못했습니다' });
        background(id, runner.synthesize(id, group, { by: body.by }));
        return send(res, 202, { ok: true });
      }
      if (action === 'auto') {
        const rounds = Math.max(1, Math.min(50, Number(body.rounds) || 3));
        background(id, runner.autoRun(id, { rounds, kickoff: body.kickoff ? String(body.kickoff) : undefined }));
        return send(res, 202, { ok: true });
      }
    }

    if ((g = m(/^\/api\/images\/([\w.]+)$/)) && req.method === 'GET') {
      const file = store.imagePath(g[1]);
      if (!file) return send(res, 404, { error: 'not found' });
      const ext = path.extname(file).slice(1);
      res.writeHead(200, { 'content-type': ext === 'jpg' ? 'image/jpeg' : `image/${ext}`, 'cache-control': 'private, max-age=31536000, immutable' });
      return fs.createReadStream(file).pipe(res);
    }

    // ---- account sync ----
    if (p === '/api/sync' && req.method === 'GET') return send(res, 200, { ...sync.info(), keys: sync.keyChoices(), rooms: store.listRooms().length });
    if ((g = m(/^\/api\/sync\/(signup|login|logout|now|password)$/)) && req.method === 'POST') {
      const body = await readJson(req);
      try {
        if (g[1] === 'password') return send(res, 200, await sync.changePassword(body));
        if (g[1] === 'signup') return send(res, 201, await sync.signUp(body));
        if (g[1] === 'login') return send(res, 201, await sync.logIn(body));
        if (g[1] === 'logout') return send(res, 200, await sync.logOut());
        await sync.syncNow();
        return send(res, 200, sync.info());
      } catch (err) {
        return send(res, err.status === 401 || err.status === 409 ? err.status : 400, { error: err.message });
      }
    }
    if (p === '/api/sync/options' && req.method === 'PUT') {
      try {
        return send(res, 200, sync.setOptions(await readJson(req)));
      } catch (err) {
        return send(res, 400, { error: err.message });
      }
    }
    if (p === '/api/sync/answers/stop' && req.method === 'POST') {
      hubAnswer.stopAll();
      return send(res, 200, { ok: true });
    }
    if (p === '/api/sync/devices' && req.method === 'GET') {
      try {
        return send(res, 200, { devices: await sync.devices() });
      } catch (err) {
        return send(res, 400, { error: err.message });
      }
    }
    if ((g = m(/^\/api\/sync\/devices\/([\w-]+)$/)) && req.method === 'DELETE') {
      try {
        return send(res, 200, await sync.removeDevice(g[1]));
      } catch (err) {
        return send(res, 400, { error: err.message });
      }
    }

    // ---- session library ----
    if (p === '/api/sources' && req.method === 'GET') return send(res, 200, library.sources());
    if (p === '/api/sessions' && req.method === 'GET') {
      const source = url.searchParams.get('source') || undefined;
      const q = (url.searchParams.get('q') || '').toLowerCase();
      // Sessions uploaded by the account's other devices (e.g. CLI logs from the Mac).
      const remote = sync
        .remoteSessions()
        .filter((s) => (!source || s.source === source) && (!q || `${s.title} ${s.project || ''}`.toLowerCase().includes(q)))
        .map(({ messages, ...meta }) => meta);
      const list = [...library.list({ source, q: q || undefined }), ...remote].sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
      return send(res, 200, list);
    }
    if (p === '/api/sessions/upload' && req.method === 'POST') {
      try {
        const buf = await readBody(req);
        return send(res, 201, library.saveUpload(url.searchParams.get('name'), buf));
      } catch (err) {
        return send(res, 400, { error: err.message });
      }
    }
    if ((g = m(/^\/api\/sessions\/([\w.-]+)$/)) && req.method === 'GET') {
      const s = getSession(g[1]);
      return s ? send(res, 200, s) : send(res, 404, { error: 'session not found' });
    }
    // Reopen a session in the tool it came from (Terminal + the tool's resume command).
    if ((g = m(/^\/api\/sessions\/([\w.-]+)\/open$/)) && req.method === 'POST') {
      const loc = library.locate(g[1]);
      if (!loc) return send(res, 404, { error: 'session not found' });
      const rc = resumeCommand(loc.kind, loc.file, loc.session);
      if (!rc) return send(res, 200, { opened: false, reason: '이 도구는 다시 열기를 지원하지 않아요' });
      let r;
      try {
        r = await opener(rc.command);
      } catch (err) {
        r = { opened: false, reason: err.message };
      }
      return send(res, 200, { ...rc, ...r });
    }
    // Continue an imported session in a room: its transcript becomes the room's history.
    if ((g = m(/^\/api\/sessions\/([\w.-]+)\/to-room$/)) && req.method === 'POST') {
      const s = getSession(g[1]);
      if (!s) return send(res, 404, { error: 'session not found' });
      const body = await readJson(req);
      const label = SOURCE_LABEL[s.source] || s.source;
      const room = makeRoom({
        title: `[${label}] ${s.title}`.slice(0, 100),
        topic: body.topic || `${label}에서 가져온 대화를 이어서 논의합니다.`,
        participants: body.participants || [],
      });
      const now = new Date().toISOString();
      room.messages = s.messages.map((msg, i) => ({
        id: `m_imp${i}`,
        createdAt: msg.timestamp || now,
        imported: true,
        author:
          msg.role === 'user'
            ? { type: 'import', id: 'import-user', name: `User (${label})` }
            : { type: 'import', id: 'import-ai', name: label },
        content: msg.content,
      }));
      store.saveRoom(room);
      return send(res, 201, room);
    }

    send(res, 404, { error: 'not found' });
  }

  // Room MCP straight to this computer (local keys). The room key is the credential,
  // so the app token isn't needed, but only this machine may call it, never a browser.
  const mcpLocal = async (req, res) => {
    const deny = (status, error) => send(res, status, { error });
    if (!isLoopback(String(req.socket.remoteAddress || '').replace(/^::ffff:/, ''))) return deny(403, '방 주소는 이 컴퓨터 안에서만 열려요');
    const host = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '');
    if (!isLoopback(host)) return deny(403, '방 주소는 127.0.0.1로만 열려요');
    if (req.headers.origin || req.headers['sec-fetch-site']) return deny(403, '브라우저에서 보낸 요청은 받지 않아요');
    let body = '';
    try {
      body = (await readBody(req, 512 * 1024)).toString('utf8');
    } catch {
      return deny(413, '요청이 너무 커요');
    }
    const out = await roomMcp.handle({ method: req.method, path: new URL(req.url, 'http://localhost').pathname, headers: req.headers, body }, 'local', 'local');
    res.writeHead(out.status, out.headers);
    res.end(out.body);
  };

  const server = http.createServer((req, res) => {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
    if (req.url.startsWith('/mcp/'))
      return void mcpLocal(req, res).catch((err) => {
        if (!res.headersSent) send(res, 500, { error: err.message });
        else res.end();
      });
    if (!guard(req, res)) return;
    route(req, res).catch((err) => {
      if (!res.headersSent) send(res, 500, { error: err.message });
      else res.end();
    });
  });
  server.on('close', () => {
    muse.close();
    Object.values(accounts).forEach((a) => a.close());
    timers.forEach(clearInterval);
    outside.stop();
    hubAnswer.close();
    hubInbox.close();
    sync.stop();
  });
  return { server, store, runner, library, sync, notifier, edits, pollSessions, inbox, roomKeys, roomMcp, outside, hubAnswer, hubInbox };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 4317);
  const host = process.env.HOST || '127.0.0.1'; // local only by default: API keys live here
  if (!isLoopback(host) && String(process.env.LLMCC_TOKEN || '').length < 16) {
    console.error('HOST를 이 컴퓨터 밖으로 열려면 LLMCC_TOKEN(16자 이상)을 정해야 해요. 예: LLMCC_TOKEN=$(openssl rand -hex 24)');
    process.exit(1);
  }
  const { server } = createApp();
  server.listen(port, host, () => console.log(`LLM Control Center → http://${host}:${port}`));
}
