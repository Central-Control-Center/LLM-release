// Front-end for LLM Control Center (vanilla JS, no build step).
// Layout and look follow the Figma page v0.1.0 (text and divider lines, no colored side lines or badges).
import { createTour, isTourDone } from './tour.js';
import { createHints } from './hints.js';
import { METHOD_TABS, filterItems, tabCounts, groupItems, splitAccounts, museChoices, museModelName } from './aifilter.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const api = async (method, url, body, raw) => {
  const res = await fetch(url, {
    method,
    headers: raw ? {} : { 'content-type': 'application/json' },
    body: raw ? body : body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
};

// 스킬 보관함 screen state (see the 스킬 section at the end of this file).
const skillUi = { tab: 'all', query: '', open: null, data: null, found: [], picked: new Set(), editing: false };
const state = { pending: [], providers: [], rooms: [], room: null, es: null, sessionId: null, typing: new Map(), modelCache: {}, settingsSection: 'ai' };
// Next-action hints (hints.js): one bubble at a time on empty screens, gone once its job is done.
const hints = createHints(() => ({
  tab: state.booted ? currentTab() : null, // nothing until boot decides whether the tour runs first
  setup: state.setup, // AI 연결 status from /api/setup (real readiness, unlike provider config)
  rooms: state.rooms,
  roomsLoaded: state.roomsLoaded,
  sessionList: state.sessionList,
  filtered: Boolean($('#session-search').value || $('#source-filter').value || $('#status-filter button.active')?.dataset.status),
}));
const SOURCE_LABEL = { 'claude-code': 'Claude Code', codex: 'Codex', 'gemini-cli': 'Gemini CLI', 'copilot-cli': 'Copilot CLI', opencode: 'OpenCode', pi: 'pi', chatgpt: 'ChatGPT 내보내기', 'claude-ai': 'Claude.ai 내보내기', upload: '업로드' };
// Each AI's own color (design data, not a UI accent). Used only for the initial avatar.
const AI_COLORS = [
  [/claude|anthropic/i, '#e0895a'],
  [/gemini/i, '#5bb4f0'],
  [/codex|openai|gpt|chatgpt/i, '#c792ea'],
  [/muse/i, '#f2a2c4'],
  [/pickle/i, '#e8d06a'],
];
const aiColor = (text) => AI_COLORS.find(([re]) => re.test(text || ''))?.[1];
const MODE_LABEL = { lead: '진행 담당 모드', compare: '비교 모드', all: '차례 모드', debate: '토론', auto: 'AI끼리 대화' };
const fmtTime = (t) => (t ? new Date(t).toLocaleString() : '');

// "방금", "10분 전", "어제", "12월 9일"
function relTime(t) {
  if (!t) return '';
  const d = new Date(t);
  const sec = (Date.now() - d.getTime()) / 1000;
  if (sec < 60) return '방금';
  if (sec < 3600) return `${Math.floor(sec / 60)}분 전`;
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return `${Math.floor(sec / 3600)}시간 전`;
  const y = new Date(today);
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return '어제';
  return `${d.getMonth() + 1}월 ${d.getDate()}일`;
}

// Korean subject particle after a name: "Claude가", "검수봇이".
const hasBatchim = (name) => {
  const c = String(name).trim().slice(-1).charCodeAt(0);
  return c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 > 0;
};
const subj = (name) => name + (hasBatchim(name) ? '이' : '가');
const obj = (name) => name + (hasBatchim(name) ? '을' : '를');

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function avatarEl(name, color) {
  const a = el('span', 'avatar', String(name || '?').trim().charAt(0).toUpperCase() || '?');
  const c = aiColor(name) || color;
  if (c) a.style.setProperty('--c', c);
  a.setAttribute('aria-hidden', 'true');
  return a;
}

function iconEl(name) {
  const img = el('img');
  img.src = `/icons/${name}.svg`;
  img.alt = '';
  img.width = 16;
  img.height = 16;
  return img;
}

const VIEWS = ['empty', 'sessions-empty', 'room', 'session', 'settings'];
function showView(name) {
  for (const v of VIEWS) $(`#view-${v}`).classList.toggle('hidden', v !== name);
}

// ---------- tabs ----------
function currentTab() {
  return $('#main-tabs button.active')?.dataset.tab || 'rooms';
}
function switchTab(tab) {
  $$('#main-tabs button').forEach((x) => x.classList.toggle('active', x.dataset.tab === tab));
  $('#side-rooms').classList.toggle('hidden', tab !== 'rooms');
  $('#side-sessions').classList.toggle('hidden', tab !== 'sessions');
  $('#side-settings').classList.toggle('hidden', tab !== 'settings');
  if (tab === 'settings') {
    showView('settings');
    showSettingsSection(state.settingsSection);
  } else if (tab === 'sessions') {
    loadSessions();
    if (state.sessionId) showView('session');
    else showSessionsEmpty();
  } else showView(state.room ? 'room' : 'empty');
  hints.refresh();
}
$$('#main-tabs button').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));

// ---------- start screen ----------
$('#start-new-room').onclick = () => $('#new-room').click();
$('#start-sessions').onclick = () => switchTab('sessions');
function renderStart() {
  const ready = state.providers.filter((p) => p.configured && p.id !== 'mock').map((p) => p.label.replace(/\s*\(.*\)$/, ''));
  $('#start-ai').textContent = ready.length
    ? `이 컴퓨터에서 ${ready.slice(0, 4).join(', ')}${ready.length > 4 ? ` 외 ${ready.length - 4}개` : ''}를 찾았어요.`
    : '설정의 AI 연결에서 이 컴퓨터에 있는 AI를 찾아요.';
}

// ---------- rooms ----------
function roomMeta(r) {
  if (r.archived) return { text: '보관됨 · 읽기만', cls: '' };
  const waiting = (r.tasks || []).find((t) => t.state === 'waiting');
  if (waiting) return { text: `내 답 기다림 · ${waiting.owner}`, cls: 'paused' };
  if (r.run) {
    const p = r.run.params || {};
    const round = p.rounds > 1 ? ` · ${Math.min((p.done || 0) + 1, p.rounds)}/${p.rounds} 라운드` : '';
    return { text: `대화 중${round}`, cls: 'running' };
  }
  if (r.interrupted) return { text: `멈춤 · ${relTime(r.updatedAt)}`, cls: 'paused' };
  const n = r.participants.filter((p) => p.enabled !== false).length;
  return { text: [MODE_LABEL[r.mode || 'lead'], n ? `${n}명` : '참가자 없음', relTime(r.updatedAt)].filter(Boolean).join(' · '), cls: '' };
}

async function loadRooms() {
  state.rooms = await api('GET', '/api/rooms');
  const ul = $('#room-list');
  ul.innerHTML = '';
  for (const r of state.rooms) {
    const li = el('li', state.room?.id === r.id ? 'active' : '');
    const meta = roomMeta(r);
    li.append(el('div', 'name', r.title), el('div', `meta ${meta.cls}`, meta.text));
    li.onclick = () => openRoom(r.id);
    ul.appendChild(li);
  }
  $('#room-list-empty').hidden = state.rooms.length > 0;
  state.roomsLoaded = true;
  hints.refresh();
}

// Starting participants: AIs that work right now without payment, else Mock.
const NICE_NAMES = { 'gemini-cli': 'Gemini', 'antigravity-cli': '안티그래비티', 'codex-cli': 'Codex', 'claude-cli': 'Claude', 'muse-cli': 'Muse Code', gemini: 'Gemini', openrouter: 'OpenRouter', groq: 'Groq', huggingface: 'HF', ollama: 'Ollama', anthropic: 'Claude', openai: 'GPT' };

$('#new-room').onclick = async () => {
  state.providers = await api('GET', '/api/providers');
  const room = await api('POST', '/api/rooms', { title: '새 대화방' }); // connected AIs join automatically
  await loadRooms();
  if (currentTab() !== 'rooms') switchTab('rooms');
  await openRoom(room.id);
  showRoomSettings(true); // a new room starts with its settings open
};

function showRoomSettings(open) {
  $('#panel-room-settings').classList.toggle('hidden', !open);
  $('#panel-participants').classList.toggle('hidden', open);
  $('#toggle-room-settings').textContent = open ? '참가자 보기' : '방 설정';
}
$('#toggle-room-settings').onclick = () => showRoomSettings($('#panel-room-settings').classList.contains('hidden'));
$('#close-room-settings').onclick = () => showRoomSettings(false);

async function openRoom(id) {
  const room = await api('GET', `/api/rooms/${id}`);
  state.room = room;
  state.typing.clear();
  $('#typing').textContent = '';
  showView('room');
  showRoomSettings(false);
  $('#auto-panel').hidden = true;
  $('#debate-panel').hidden = true;
  $('#room-title').value = room.title;
  $('#room-topic').value = room.topic;
  renderRoomControls();
  renderMessages();
  renderParticipants();
  keyUi.list = [];
  renderRoomKeys();
  loadRoomKeys();
  renderContinue();
  setRoomView(state.roomView || 'chat');
  setStatus(room.status);
  $$('#room-list li').forEach((li, i) => li.classList.toggle('active', state.rooms[i]?.id === id));

  state.es?.close();
  const es = new EventSource(`/api/rooms/${id}/events`);
  state.es = es;
  es.addEventListener('message', (e) => {
    const msg = JSON.parse(e.data);
    if (!state.room.messages.some((m) => m.id === msg.id)) state.room.messages.push(msg);
    appendMessage(msg, true);
    if (msg.author?.type === 'system') onKeyEvent(msg);
    renderContinue();
  });
  es.addEventListener('typing', (e) => {
    const t = JSON.parse(e.data);
    if (t.done) state.typing.delete(t.agentId);
    else state.typing.set(t.agentId, t.name);
    $('#typing').textContent = state.typing.size ? `${[...state.typing.values()].join(', ')} 입력 중…` : '';
  });
  es.addEventListener('status', (e) => setStatus(JSON.parse(e.data)));
  // 이어가기: this room was archived (here or on another screen), or the summary is being read in pieces.
  es.addEventListener('room', (e) => {
    Object.assign(state.room, JSON.parse(e.data));
    renderContinue();
    renderSummary();
  });
  es.addEventListener('summary-progress', (e) => continueProgress(JSON.parse(e.data)));
  // Changed on another device: reload the room (or leave it if it was deleted there).
  es.addEventListener('synced', async (e) => {
    const d = JSON.parse(e.data);
    if (state.room?.id !== d.roomId) return;
    if (d.deleted) {
      state.room = null;
      state.es?.close();
      showView('empty');
    } else {
      const fresh = await api('GET', `/api/rooms/${d.roomId}`).catch(() => null);
      if (!fresh || state.room?.id !== d.roomId) return;
      state.room = fresh;
      if (document.activeElement !== $('#room-title')) $('#room-title').value = fresh.title;
      if (document.activeElement !== $('#room-topic')) $('#room-topic').value = fresh.topic;
      renderRoomControls();
      renderMessages();
      renderParticipants();
    }
    loadRooms();
  });
  es.addEventListener('retry', (e) => {
    const d = JSON.parse(e.data);
    $('#run-status').textContent = `일시적인 오류라서 다시 시도하는 중 (${d.attempt}번째)…`;
  });
  es.addEventListener('tasks', (e) => {
    state.room.tasks = JSON.parse(e.data);
    renderRoomTabs();
    if (state.roomView === 'board') renderBoard();
  });
  es.addEventListener('message-update', (e) => {
    const m = JSON.parse(e.data);
    const i = state.room.messages.findIndex((x) => x.id === m.id);
    if (i >= 0) state.room.messages[i] = m;
    renderMessages();
  });
  es.addEventListener('edit', (e) => {
    const d = JSON.parse(e.data);
    $$(`.edit-block[data-edit="${d.id}"]`).forEach((b) => fillEditBlock(b, d));
  });
  es.addEventListener('participants', (e) => {
    state.room.participants = JSON.parse(e.data);
    renderParticipants();
    renderRoomControls();
  });
}

// One line above the composer: a dot and text, with stop or resume on the right.
function setStatus(s) {
  state.status = s;
  $$('.manual-card').forEach(refreshManualCard);
  const running = s?.running;
  const interrupted = !running && state.room?.interrupted;
  $('#auto-start').disabled = running;
  $('#debate-open').disabled = running;
  $('#auto-open').disabled = running;
  const bar = $('#run-bar');
  bar.hidden = !running && !interrupted;
  bar.classList.toggle('paused', !!interrupted || !!s?.waiting?.length);
  $('#stop').hidden = !running;
  $('#resume').hidden = !interrupted;
  if (running) {
    const round = s.rounds > 1 ? `${s.round}/${s.rounds} 라운드` : '';
    $('#run-status').textContent = s.waiting?.length
      ? '앱에서 받은 답을 붙여 넣기를 기다리는 중'
      : s.mode === 'debate'
        ? `토론 ${round} 진행 중`
        : s.mode === 'auto'
          ? `AI끼리 ${round} 진행 중`
          : `답하는 중${s.calls ? ` · AI 호출 ${s.calls}/${s.maxCalls}` : ''}`;
  } else if (interrupted) {
    const p = state.room.interrupted.params || {};
    const done = p.rounds > 1 ? ` ${p.rounds}라운드 중 ${p.done || 0}라운드까지 끝났어요.` : '';
    $('#run-status').textContent = `서버가 다시 켜지면서 멈췄어요.${done}`;
  }
  if (!running) loadRooms();
}

function participantOf(author) {
  return state.room?.participants.find((p) => p.id === author.id);
}
function colorFor(author) {
  return participantOf(author)?.color;
}

// AI message: initial avatar, name line, body. No box, no colored line.
function agentMsgEl(m, { sub = '', subTitle = '', answer = false } = {}) {
  const div = el('div', 'msg agent');
  div.appendChild(avatarEl(m.author.name, colorFor(m.author)));
  const content = el('div', 'content');
  const head = el('div', 'head');
  head.appendChild(el('span', 'who', m.author.name));
  if (sub) {
    const s = el('span', 'sub caption muted', sub);
    if (subTitle) s.title = subTitle;
    head.appendChild(s);
  }
  content.append(head, el('div', answer ? 'body answer' : 'body', m.content));
  div.appendChild(content);
  return div;
}

// One line under an answer: icon, short label, text.
function lineEl(icon, label, text, bad) {
  const div = el('div', `msg line${bad ? ' bad' : ''}`);
  if (icon) div.appendChild(iconEl(icon));
  div.append(el('span', 'label', label), el('span', 'text', text));
  return div;
}

// A copy & paste member's turn: the request to copy, and a box for the app's reply.
function manualEl(m) {
  const div = el('div', 'msg agent manual-card');
  div.dataset.request = m.requestId;
  div.appendChild(avatarEl(m.author.name, colorFor({ id: m.agentId })));
  const content = el('div', 'content');
  content.innerHTML = `<div class="head"><span class="who"></span><span class="sub caption muted state"></span></div>
    <div class="body"></div>
    <pre class="prompt"></pre>
    <textarea class="reply" rows="3" placeholder="받은 답을 여기에 붙여 넣기"></textarea>
    <div class="manual-actions"><button type="button" class="secondary copy">요청 복사</button><button type="button" class="secondary send">답 넣기</button><button type="button" class="ghost skip">건너뛰기</button></div>`;
  $('.who', content).textContent = m.author.name;
  $('.body', content).textContent = m.content;
  $('.prompt', content).textContent = m.prompt || '';
  div.appendChild(content);
  const copy = $('.copy', div);
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(m.prompt || '');
      copy.textContent = '복사했어요';
    } catch {
      copy.textContent = '위 글을 직접 복사해 주세요';
    }
    setTimeout(() => (copy.textContent = '요청 복사'), 1500);
  };
  const post = async (reply) => {
    try {
      await api('POST', `/api/rooms/${state.room.id}/paste`, { requestId: m.requestId, reply });
    } catch (err) {
      alert(err.message);
    }
  };
  $('.send', div).onclick = () => {
    const v = $('.reply', div).value.trim();
    if (!v) return $('.reply', div).focus();
    post(v);
  };
  $('.skip', div).onclick = () => post(null);
  refreshManualCard(div);
  return div;
}

function refreshManualCard(div) {
  const open = (state.status?.waiting || []).includes(div.dataset.request);
  div.classList.toggle('closed', !open);
  for (const e of div.querySelectorAll('.reply, .send, .skip, .copy')) e.disabled = !open;
  $('.state', div).textContent = open ? '답을 기다리는 중' : '이 차례는 끝났어요';
}

// ---------- 38 다른 AI에게 검토 요청 ----------
const canReviewFor = (m) => (state.room?.archived ? [] : (state.room?.participants || []).filter((p) => p.enabled !== false && p.id !== m.author.id));
const reviewable = (m) => m.id && m.author.type === 'agent' && !m.error && !['review', 'adjudication', 'debate', 'verdict'].includes(m.kind) && !m.debate && canReviewFor(m).length > 0;
function reviewLinkEl(m) {
  const b = el('button', 'link review-link', '다른 AI에게 검토 요청');
  b.type = 'button';
  b.onclick = () => openReviewPick(m, b);
  return b;
}
function openReviewPick(m, anchor) {
  $('#review-pick')?.remove();
  const pop = el('form', 'review-pick');
  pop.id = 'review-pick';
  pop.setAttribute('popover', 'auto');
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', '검토를 맡길 AI 고르기');
  pop.appendChild(el('div', 'label', '누구에게 검토를 맡길까요? 여러 명도 돼요'));
  const list = el('div', 'review-ais');
  const ais = canReviewFor(m);
  for (const p of ais) {
    const row = el('label', 'review-ai');
    const box = el('input');
    box.type = 'checkbox';
    box.value = p.id;
    const role = { reviewer: '검토자', lead: '진행 담당', worker: '작업자' }[roleOf(state.room, p)];
    row.append(box, avatarEl(p.name, p.color), el('span', '', p.name), el('span', 'caption muted grow', `${p.llm || p.name} · ${role}`), el('span', 'caption muted picked', '고름'));
    list.appendChild(row);
  }
  pop.appendChild(list);
  const f = el('label', 'review-focus');
  const focus = el('input');
  focus.maxLength = 300;
  focus.placeholder = '예: 요금이 토요일 기준인지';
  f.append(el('span', 'caption muted', '특히 볼 부분 (안 적어도 돼요)'), focus);
  const act = el('div', 'row');
  const ok = el('button', 'primary', '검토 요청');
  const no = el('button', 'ghost', '취소');
  no.type = 'button';
  no.onclick = () => pop.hidePopover();
  act.append(ok, no);
  const msg = el('div', 'caption danger');
  pop.append(f, act, msg);
  const picked = () => $$('input[type=checkbox]:checked', pop).map((x) => x.value);
  const refresh = () => (ok.disabled = !picked().length);
  // Start with the room's reviewer when it has one, so one tap is enough.
  const first = ais.find((p) => p.role === 'reviewer') || (ais.length === 1 && ais[0]);
  for (const x of $$('input[type=checkbox]', pop)) {
    x.checked = x.value === first?.id;
    x.onchange = refresh;
  }
  refresh();
  pop.onsubmit = async (e) => {
    e.preventDefault();
    ok.disabled = true;
    try {
      await api('POST', `/api/rooms/${state.room.id}/review`, { messageId: m.id, reviewers: picked(), focus: focus.value });
      pop.hidePopover();
    } catch (err) {
      msg.textContent = err.message;
      refresh();
    }
  };
  pop.addEventListener('toggle', (e) => e.newState === 'closed' && pop.remove());
  document.body.appendChild(pop);
  pop.showPopover();
  // Above the link when it fits there, else below, always inside the window.
  const a = anchor.getBoundingClientRect();
  const { offsetWidth: w, offsetHeight: h } = pop;
  pop.style.left = `${Math.max(8, Math.min(a.left, innerWidth - w - 8))}px`;
  pop.style.top = `${Math.max(8, a.top - h - 8 >= 8 ? a.top - h - 8 : Math.min(a.bottom + 8, innerHeight - h - 8))}px`;
  $('input', pop)?.focus();
}
// Asked on the phone, which closed in the middle: "going on" for this long means it isn't.
const cutOff = (at) => !state.status?.running && Date.now() - Date.parse(at || 0) > 10 * 60000;
// "Gemini에게 검토를 맡겼어요 · 살펴보는 중", or why it didn't happen.
function reviewAskEl(m) {
  const a = { ...m.reviewAsk };
  if (a.state === 'running' && cutOff(m.createdAt)) a.state = 'stopped';
  const div = el('div', 'msg system review-ask');
  if (a.state === 'running') {
    const stop = el('button', 'link', '멈추기');
    stop.type = 'button';
    stop.onclick = () => api('POST', `/api/rooms/${state.room.id}/stop`);
    div.append(el('span', '', `${m.content} · 살펴보는 중`), stop);
    return div;
  }
  const lines = a.state === 'failed' ? a.failed.map((f) => `${subj(f.name)} ${f.why} 검토하지 못했어요`) : [a.state === 'stopped' ? `${m.content} · 멈췄어요` : m.content];
  for (const t of lines) div.appendChild(el('div', '', t));
  const target = state.room.messages.find((x) => x.id === a.targetId);
  const newest = state.room.messages.filter((x) => x.reviewAsk?.targetId === a.targetId).at(-1)?.id === m.id;
  if (a.state !== 'done' && newest && target && canReviewFor(target).length) {
    const again = el('button', 'secondary', a.state === 'failed' ? '다른 AI 고르기' : '다시 맡기기');
    again.type = 'button';
    again.onclick = () => openReviewPick(target, again);
    div.appendChild(again);
  }
  return div;
}
// Under the last open review of an answer: let its author fix it, or leave it.
function reviewActsEl(m) {
  const row = el('div', 'row');
  const stateOf = (x) => (x.review?.state === 'fixing' && cutOff(x.review.at) ? 'open' : x.review?.state);
  if (stateOf(m) === 'fixing') return el('div', 'caption muted', '의견을 반영해 고치는 중');
  if (m.review.state === 'kept') return el('div', 'caption muted', '그대로 두기로 했어요');
  if (stateOf(m) !== 'open') return null;
  const open = state.room.messages.filter((x) => x.reviewOf === m.reviewOf && stateOf(x) === 'open');
  if (open.at(-1)?.id !== m.id) return null;
  const target = state.room.messages.find((x) => x.id === m.reviewOf);
  const call = async (choice) => {
    row.querySelectorAll('button').forEach((x) => (x.disabled = true));
    try {
      await api('POST', `/api/rooms/${state.room.id}/review/${m.id}`, { choice });
    } catch (err) {
      alert(err.message);
      row.querySelectorAll('button').forEach((x) => (x.disabled = false));
    }
  };
  if (target && participantOf(target.author)?.enabled !== false) {
    const fix = el('button', 'secondary', `${target.author.name}에게 고쳐 달라고 하기`);
    fix.onclick = () => call('fix');
    row.appendChild(fix);
  }
  const keep = el('button', 'ghost', '그대로 두기');
  keep.onclick = () => call('keep');
  row.appendChild(keep);
  return row;
}

const KIND_SUB = { synthesis: '최종 답', review: '검수', fix: '수정', adjudication: '진행 담당 판정', verdict: '심판 판정' };

function messageEl(m) {
  if (m.kind === 'manual') return manualEl(m);
  const type = m.author.type;
  if (type === 'human' || (type === 'import' && m.author.id === 'import-user')) {
    const div = el('div', 'msg human');
    div.appendChild(el('div', 'body', m.content));
    appendImages(div, m);
    return div;
  }
  if (m.kind === 'numcheck' || m.kind === 'coverage') {
    const bad = m.kind === 'numcheck' ? (m.checks || []).some((c) => c.ok === false) : (m.items || []).some((c) => !c.covered);
    return lineEl(bad ? 'alert' : 'check', m.author.name, m.content, bad);
  }
  if (m.kind === 'plan') return lineEl(null, `${subj(m.author.name)} 나눠 맡겼어요`, m.content);
  if (m.kind === 'no-owner') return noOwnerEl(m);
  if (m.reviewAsk) return reviewAskEl(m);
  if (m.kind === 'summary') return summaryMsgEl(m);
  if (m.kind === 'continued') return roomLinkLineEl(m.content, m.roomId, '새 방 보기');
  if (type === 'system') return m.kind ? lineEl(null, m.author.name, m.content) : el('div', 'msg system', m.content);

  // AI (room agent, or an AI in an imported/viewed session)
  const parts = [];
  if (m.debate) parts.push(m.debate.position, `${m.debate.round}라운드`);
  if (m.review) parts.push('검토 의견', ...(m.review.points ? [`고칠 점 ${m.review.points}개`] : m.review.points === 0 ? ['고칠 점 없음'] : []));
  else if (m.kind === 'revised') parts.push(`${(m.revisedFrom || []).join(', ')} 의견을 반영함`);
  else if (KIND_SUB[m.kind]) parts.push(KIND_SUB[m.kind]);
  let title = '';
  if (type === 'agent') {
    const who = participantOf(m.author);
    if (m.via === 'mcp') parts.push('방 주소로 씀');
    else if (m.pasted) parts.push('앱에서 붙여 넣음');
    else if (!parts.length) parts.push(who?.llm && who.llm !== who.name ? who.llm : m.author.provider);
    title = m.via === 'mcp' ? '이 AI가 방 주소(MCP)로 직접 쓴 글' : `${m.author.provider}/${m.author.model || '-'}${m.ms ? ` · ${(m.ms / 1000).toFixed(1)}초` : ''}`;
  } else if (m.author.source) parts.push(m.author.source);
  if (m.error) {
    const div = agentMsgEl(
      { ...m, content: `다시 보내거나, ${obj(m.author.name)} 빼고 이어서 할 수 있어요.` },
      { sub: [...parts.filter((p) => p !== m.author.provider), String(m.content).replace(/^오류:\s*/, '')].join(' · '), subTitle: title },
    );
    div.classList.add('error');
    return div;
  }
  const div = agentMsgEl(m, { sub: parts.join(' · '), subTitle: title, answer: ['synthesis', 'verdict', 'adjudication'].includes(m.kind) });
  if (type === 'import') div.classList.add('import');
  appendImages($('.content', div), m);
  const acts = m.review && !state.room?.archived && reviewActsEl(m);
  if (acts) $('.content', div).appendChild(acts);
  else if (reviewable(m)) $('.content', div).appendChild(reviewLinkEl(m));
  if (m.editId || m.editError || m.approval) {
    const wrap = el('div', 'msg-wrap');
    wrap.append(div, m.approval ? approvalEl(m) : editBlockEl(m));
    return wrap;
  }
  return div;
}

function appendImages(parent, m) {
  if (!m.images?.length) return;
  const pics = el('div', 'msg-images');
  for (const img of m.images) {
    const a = el('a');
    a.href = `/api/images/${encodeURIComponent(img.id)}`;
    a.target = '_blank';
    const i = el('img');
    i.alt = '첨부 사진';
    i.loading = 'lazy';
    i.src = `/api/images/${encodeURIComponent(img.id)}`;
    a.appendChild(i);
    pics.appendChild(a);
  }
  parent.appendChild(pics);
}

// Parallel answers to the same question sit side by side, with a merge / cross-check button.
function compareGroupEl(group) {
  const wrap = el('div', 'compare-group');
  wrap.dataset.group = group;
  wrap.innerHTML = `<div class="caption muted compare-head"></div><div class="compare-cols"></div>
    <div class="compare-actions"><span class="caption muted">종합할 AI</span><select class="synth-by" aria-label="종합할 AI"></select><button class="secondary synth">서로 검토한 뒤 종합</button></div>`;
  const sel = $('.synth-by', wrap);
  for (const p of state.room.participants.filter((x) => x.enabled)) {
    const o = el('option', '', p.name);
    o.value = p.id;
    sel.appendChild(o);
  }
  if (state.room.leadId) sel.value = state.room.leadId;
  $('.synth', wrap).onclick = async () => {
    try {
      await api('POST', `/api/rooms/${state.room.id}/synthesize`, { group, by: sel.value });
    } catch (err) {
      alert(err.message);
    }
  };
  return wrap;
}

function placeMessage(box, m) {
  if (m.kind === 'parallel' && m.group) {
    let g = box.querySelector(`.compare-group[data-group="${m.group}"]`);
    if (!g) box.appendChild((g = compareGroupEl(m.group)));
    $('.compare-cols', g).appendChild(messageEl(m));
    const n = $('.compare-cols', g).children.length;
    $('.compare-head', g).textContent = `${n}명이 각자 답했어요`;
    return;
  }
  const node = messageEl(m);
  if (m.id) node.dataset.mid = m.id;
  box.appendChild(node);
}

const EXAMPLES = ['이번 주 할 일 정리해 줘', '이 코드 리뷰해 줘', '여행 일정 짜 줘'];
// Empty room: a short left-aligned prompt with example questions.
function roomStartEl() {
  const names = state.room.participants.filter((p) => p.enabled !== false).map((p) => p.name);
  const div = el('div', 'start room-start');
  div.append(
    el('div', 'title-md', '무엇을 같이 이야기할까요?'),
    el('p', 'lead muted', names.length ? `${subj(names.join(', '))} 들어왔어요. 첫 메시지를 보내면 바로 시작해요.` : '아직 참가자가 없어요. 오른쪽에서 AI를 추가해 주세요.'),
  );
  const row = el('div', 'row');
  for (const q of EXAMPLES) {
    const b = el('button', 'ghost', q);
    b.type = 'button';
    b.onclick = () => {
      $('#input').value = q;
      $('#input').focus();
      autoGrow();
    };
    row.appendChild(b);
  }
  div.appendChild(row);
  return div;
}

function renderMessages() {
  const box = $('#messages');
  box.innerHTML = '';
  const empty = !state.room.continuedFrom && !state.room.messages.some((m) => m.author.type !== 'system');
  for (const m of state.room.messages) placeMessage(box, m);
  if (empty) box.appendChild(roomStartEl());
  $('#input').placeholder = empty ? '첫 메시지를 입력하세요' : '메시지를 입력하세요. @이름으로 특정 AI만 부를 수 있어요';
  box.scrollTop = box.scrollHeight;
}

function appendMessage(m) {
  const box = $('#messages');
  $('.room-start', box)?.remove();
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
  if (m.review) return renderMessages(); // the buttons move to the last review
  placeMessage(box, m);
  if (nearBottom) box.scrollTop = box.scrollHeight;
}

function renderSummary() {
  const r = state.room;
  if (!r) return;
  const lead = r.participants.find((p) => p.id === r.leadId);
  const mode = r.mode || 'lead';
  const checks = [r.numberCheck !== false && '숫자 검산', r.coverageCheck !== false && '누락 체크'].filter(Boolean);
  $('#room-summary').textContent = [
    mode === 'lead' ? (lead ? `진행 담당 ${lead.name}` : '진행 담당 자동') : MODE_LABEL[mode],
    r.respondWhen === 'mention' ? '@이름으로 부를 때만 답' : '메시지마다 답',
    ruleLines(r.rules).length ? `방 규칙 ${ruleLines(r.rules).length}줄` : '',
    roomSkillCount(r) ? `스킬 ${roomSkillCount(r)}개` : '',
    r.followUpRounds ? `답한 뒤 ${r.followUpRounds}라운드 더` : '',
    checks.length ? `${checks.join('과 ')} 켜짐` : '',
    r.autoParticipants !== false ? '연결된 AI 자동 참여' : '',
    r.workFolder ? `실제 작업 모드 · ${shortProject(r.workFolder)}` : '',
    r.continuedFrom ? `${r.continuedFrom.title}에서 이어짐` : '',
    r.archived ? '보관됨 · 읽기만' : roomContext(r).hidden ? `AI가 앞부분 글 ${roomContext(r).hidden}개를 못 보고 있어요` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

// ---------- room rules (방 규칙) and lead rules (진행 지침) ----------
// Same text as DEFAULT_LEAD_RULES in src/rooms.js.
const DEFAULT_LEAD_RULES = '한 단계에는 담당 AI 한 명만 두기\n마칠 때 결론 한 줄(확정 · 보류 · 후속 담당) 붙이기\n보고할 때 끝낸 일과 정한 일을 나눠 쓰기\n내가 정한 내용은 다음 지시에 그대로 반영하기';
const ruleLines = (t) => String(t || '').split('\n').map((l) => l.trim()).filter(Boolean);
function renderRules() {
  const r = state.room;
  if (!r) return;
  const lines = ruleLines(r.rules);
  const list = $('#rules-list');
  list.innerHTML = '';
  for (const l of lines) list.appendChild(el('li', '', l));
  $('#rules-meta').textContent = lines.length
    ? `${lines.length}줄 · ${r.rules.length.toLocaleString()} / 1,200자`
    : '아직 없어요. 방 이름과 첫 질문을 보고 AI가 초안을 써 줄 수 있어요.';
  $('#edit-rules').textContent = lines.length ? '편집' : '적기';
  $('#draft-rules-inline').hidden = !!lines.length;
  renderInstrBlock();
  const lead = ruleLines(r.leadRules);
  $('#lead-rules-meta').textContent = lead.length ? `진행 지침 ${lead.length}줄 · 진행 담당 AI만 받아요` : '진행 지침 없음';
}
function countRules() {
  for (const [input, out, max] of [['#rules-input', '#rules-count', 1200], ['#lead-rules-input', '#lead-rules-count', 800]]) {
    const v = $(input).value;
    $(out).textContent = `${ruleLines(v).length}줄 · ${v.length.toLocaleString()} / ${max.toLocaleString()}자`;
  }
}
function openRules({ focus = 'rules', draft } = {}) {
  const r = state.room;
  if (!r) return;
  $('#rules-input').value = draft ?? r.rules ?? '';
  $('#lead-rules-input').value = r.leadRules ?? '';
  $('#rules-error').hidden = true;
  countRules();
  renderRulesExceptions();
  if (!INSTR.data) fetchInstructions().then(renderRulesExceptions, () => {});
  $('#rules-dialog').showModal();
  $(focus === 'lead' ? '#lead-rules-input' : '#rules-input').focus();
}
async function draftRulesInto(button) {
  const label = button.textContent;
  button.disabled = true;
  button.textContent = '쓰는 중…';
  try {
    const { draft } = await api('POST', `/api/rooms/${state.room.id}/rules/draft`, {});
    return draft;
  } catch (e) {
    $('#rules-error').textContent = e.message;
    $('#rules-error').hidden = false;
    return null;
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
}
$('#edit-rules').onclick = () => openRules();
$('#edit-lead-rules').onclick = () => openRules({ focus: 'lead' });
$('#draft-rules-inline').onclick = async (e) => {
  const draft = await draftRulesInto(e.currentTarget);
  openRules({ draft: draft ?? '' });
  if (draft == null) $('#rules-error').hidden = false;
};
$('#draft-rules').onclick = async (e) => {
  if ($('#rules-input').value.trim() && !confirm('지금 적은 방 규칙을 AI 초안으로 바꿀까요?')) return;
  const draft = await draftRulesInto(e.currentTarget);
  if (draft != null) $('#rules-input').value = draft;
  countRules();
};
$('#rules-reset').onclick = () => {
  $('#rules-input').value = '';
  $('#lead-rules-input').value = DEFAULT_LEAD_RULES;
  countRules();
};
$('#rules-input').addEventListener('input', countRules);
$('#lead-rules-input').addEventListener('input', countRules);
$('#rules-save').onclick = async () => {
  const room = await api('PATCH', `/api/rooms/${state.room.id}`, { rules: $('#rules-input').value, leadRules: $('#lead-rules-input').value, ...rulesExceptionsPatch() });
  state.room = { ...state.room, ...room };
  $('#rules-dialog').close();
  renderRules();
  renderRoomSkills();
  renderSummary();
  renderMessages();
};


const saveMeta = async () => {
  if (!state.room) return;
  await api('PATCH', `/api/rooms/${state.room.id}`, { title: $('#room-title').value, topic: $('#room-topic').value });
  loadRooms();
};
$('#room-title').addEventListener('change', saveMeta);
$('#room-title').addEventListener('keydown', (e) => e.key === 'Enter' && e.target.blur());
$('#room-topic').addEventListener('change', saveMeta);

$('#delete-room').onclick = async () => {
  if (!state.room || !confirm('이 대화방을 삭제할까요?')) return;
  await api('DELETE', `/api/rooms/${state.room.id}`);
  state.es?.close();
  state.room = null;
  await loadRooms();
  showView('empty');
};

// ---------- composer ----------
function autoGrow() {
  const t = $('#input');
  t.style.height = 'auto';
  t.style.height = Math.min(t.scrollHeight, 240) + 'px';
}
$('#input').addEventListener('input', autoGrow);

$('#composer').addEventListener('submit', async (e) => {
  e.preventDefault();
  const content = $('#input').value.trim();
  if ((!content && !state.pending.length) || !state.room) return;
  try {
    await api('POST', `/api/rooms/${state.room.id}/messages`, { content, images: state.pending.map((p) => p.dataUrl) });
    $('#input').value = '';
    autoGrow();
    state.pending = [];
    renderAttachments();
  } catch (err) {
    alert(err.message);
  }
});
// ---------- pasted / attached pictures ----------
const MAX_PICS = 4;
function renderAttachments() {
  const box = $('#attachments');
  box.innerHTML = '';
  box.hidden = !state.pending.length;
  state.pending.forEach((p, i) => {
    const item = el('div', 'attachment');
    item.innerHTML = '<img alt="붙인 사진" /><button type="button" class="ghost" title="빼기">✕</button>';
    $('img', item).src = p.dataUrl;
    $('button', item).onclick = () => {
      state.pending.splice(i, 1);
      renderAttachments();
    };
    box.appendChild(item);
  });
}
function addPictures(files) {
  for (const file of files) {
    if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) continue;
    if (state.pending.length >= MAX_PICS) return alert(`사진은 한 번에 ${MAX_PICS}장까지 붙일 수 있어요.`);
    if (file.size > 5 * 1024 * 1024) {
      alert('사진은 한 장에 5MB까지 붙일 수 있어요.');
      continue;
    }
    const reader = new FileReader();
    reader.onload = () => {
      state.pending.push({ dataUrl: reader.result });
      renderAttachments();
    };
    reader.readAsDataURL(file);
  }
}
$('#input').addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/'));
  if (files.length) {
    e.preventDefault();
    addPictures(files);
  }
});
$('#composer').addEventListener('dragover', (e) => e.preventDefault());
$('#composer').addEventListener('drop', (e) => {
  const files = [...(e.dataTransfer?.files || [])];
  if (files.some((f) => f.type.startsWith('image/'))) {
    e.preventDefault();
    addPictures(files);
  }
});
$('#attach-input').addEventListener('change', (e) => {
  addPictures([...e.target.files]);
  e.target.value = '';
});

$('#input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    $('#composer').requestSubmit();
  }
});

// ---------- AI끼리 대화 ----------
$('#auto-open').onclick = () => {
  $('#debate-panel').hidden = true;
  $('#auto-panel').hidden = !$('#auto-panel').hidden;
  if (!$('#auto-panel').hidden) $('#auto-rounds').focus();
};
$('#auto-close').onclick = () => ($('#auto-panel').hidden = true);
$('#auto-panel').addEventListener('submit', async (e) => {
  e.preventDefault();
  const kickoff = $('#input').value.trim();
  try {
    await api('POST', `/api/rooms/${state.room.id}/auto`, { rounds: Number($('#auto-rounds').value), kickoff: kickoff || undefined });
    $('#input').value = '';
    autoGrow();
    $('#auto-panel').hidden = true;
  } catch (err) {
    alert(err.message);
  }
});
$('#stop').onclick = () => api('POST', `/api/rooms/${state.room.id}/stop`);

// ---------- debate ----------
$('#debate-open').onclick = () => {
  $('#auto-panel').hidden = true;
  const panel = $('#debate-panel');
  panel.hidden = !panel.hidden;
  if (panel.hidden) return;
  const sel = $('#debate-judge');
  sel.innerHTML = '<option value="">자동 (검수 AI나 남는 AI)</option>';
  for (const p of state.room.participants.filter((x) => x.enabled)) {
    const o = el('option', '', p.name);
    o.value = p.id;
    sel.appendChild(o);
  }
  if (!$('#debate-topic').value) $('#debate-topic').value = $('#input').value.trim();
  $('#debate-topic').focus();
};
$('#debate-close').onclick = () => ($('#debate-panel').hidden = true);
$('#debate-panel').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('POST', `/api/rooms/${state.room.id}/debate`, {
      topic: $('#debate-topic').value.trim(),
      rounds: Number($('#debate-rounds').value) || 3,
      judgeId: $('#debate-judge').value || undefined,
      sides: $('#debate-sides').value.trim() || undefined,
    });
    $('#debate-panel').hidden = true;
    $('#debate-topic').value = '';
    if ($('#input').value.trim()) $('#input').value = '';
  } catch (err) {
    alert(err.message);
  }
});

$('#resume').onclick = async () => {
  try {
    await api('POST', `/api/rooms/${state.room.id}/resume`);
    delete state.room.interrupted;
  } catch (err) {
    alert(err.message);
    delete state.room.interrupted;
    setStatus(state.status);
  }
};

// ---------- participants ----------
async function modelsFor(provider) {
  if (!state.modelCache[provider]) {
    state.modelCache[provider] = api('GET', `/api/providers/${provider}/models`).then((r) => r.models || []).catch(() => []);
  }
  return state.modelCache[provider];
}

const ROLE_LABEL = { worker: '작업', reviewer: '검수' };
function participantSub(p, el) {
  const provider = el ? $('.p-provider', el).value : p.provider;
  const pr = state.providers.find((x) => x.id === provider);
  const role = el ? $('.p-role', el).value : p.role;
  const r = state.room;
  const isLead = r && (r.mode || 'lead') === 'lead' && ((r.leadId && r.leadId === p.id) || (r.coLeadId && r.coLeadId === p.id && r.leadId));
  if (pr && !pr.configured && provider !== 'mock' && provider !== 'manual') {
    return `연결 끊김 · ${provider.endsWith('-cli') ? `${provider.replace(/-cli$/, '')} login 필요` : '키 필요'}`;
  }
  const label = provider === 'manual' ? '복사·붙여넣기' : (pr?.label || provider).replace(/\s*\(.*\)$/, '');
  return `${label} · ${isLead ? (r.coLeadId ? '공동 진행 담당' : '진행 담당') : ROLE_LABEL[role] || '작업'}`;
}

// Collect the editor fields back into participant objects.
function readParticipants() {
  return $$('#participant-list .participant').map((pel) => {
    const provider = $('.p-provider', pel).value;
    return {
      id: pel.dataset.id || undefined,
      name: $('.p-name', pel).value.trim() || 'AI',
      provider,
      model: $('.p-model', pel).value.trim() || state.providers.find((x) => x.id === provider)?.defaultModel || '',
      persona: $('.p-persona', pel).value,
      color: $('.p-color', pel).value,
      enabled: $('.p-enabled', pel).checked,
      role: $('.p-role', pel).value,
      share: $('.p-share', pel).value,
      shareImages: $('.p-images', pel).checked,
      auto: pel.dataset.auto === '1',
      strengths: pel.dataset.strengths || '',
      weaknesses: pel.dataset.weaknesses || '',
    };
  });
}

async function saveParticipants() {
  const participants = readParticipants();
  const names = participants.map((p) => p.name);
  if (new Set(names).size !== names.length) return alert('참가자 이름이 겹치지 않게 해 주세요.');
  state.room = { ...state.room, ...(await api('PATCH', `/api/rooms/${state.room.id}`, { participants })) };
  renderParticipants();
  renderMessages();
  renderSummary();
  loadRooms();
}

function markDirty() {
  $('#save-participants').hidden = false;
}

function participantEl(p, i) {
  const pel = $('#participant-tpl').content.firstElementChild.cloneNode(true);
  pel.dataset.id = p.id || '';
  const color = p.color || aiColor(`${p.name} ${p.provider}`) || '#9aa2b5';
  $('.avatar', pel).replaceWith(avatarEl(p.name, color));
  $('.p-title', pel).textContent = p.name || '';
  $('.p-color', pel).value = /^#[0-9a-f]{6}$/i.test(color) ? color : '#9aa2b5';
  $('.p-name', pel).value = p.name || '';
  $('.p-enabled', pel).checked = p.enabled !== false;
  pel.classList.toggle('off', p.enabled === false);
  $('.p-persona', pel).value = p.persona || '';
  $('.p-role', pel).value = p.role === 'reviewer' ? 'reviewer' : 'worker';
  $('.p-share', pel).value = ['recent', 'minimal'].includes(p.share) ? p.share : 'all';
  $('.p-images', pel).checked = p.shareImages !== false;
  const sel = $('.p-provider', pel);
  for (const pr of state.providers) {
    const o = el('option', '', pr.label + (pr.configured ? '' : pr.id.endsWith('-cli') ? ' (설치 안 됨)' : ' (키 없음)'));
    o.value = pr.id;
    sel.appendChild(o);
  }
  sel.value = p.provider || 'mock';
  $('.p-sub', pel).textContent = participantSub(p);
  const model = $('.p-model', pel);
  const dl = $('datalist', pel);
  dl.id = `models-${i}-${Math.random().toString(36).slice(2, 7)}`;
  model.setAttribute('list', dl.id);
  model.value = p.model || '';
  const fill = async () => {
    const pr = state.providers.find((x) => x.id === sel.value);
    model.placeholder = pr?.defaultModel || (sel.value.endsWith('-cli') ? 'CLI 기본 모델' : '모델 (비우면 첫 번째)');
    dl.innerHTML = '';
    for (const m of await modelsFor(sel.value)) {
      const o = el('option');
      o.value = m;
      dl.appendChild(o);
    }
  };
  sel.onchange = () => {
    model.value = '';
    fill();
  };
  const edit = $('.p-edit', pel);
  $('.p-info', pel).onclick = () => {
    edit.hidden = !edit.hidden;
    pel.classList.toggle('open', !edit.hidden);
    if (!edit.hidden) fill();
  };
  edit.addEventListener('input', markDirty);
  edit.addEventListener('change', markDirty);
  // The switch saves right away.
  $('.p-enabled', pel).onchange = () => {
    pel.classList.toggle('off', !$('.p-enabled', pel).checked);
    saveParticipants();
  };
  $('.p-remove', pel).onclick = () => {
    pel.remove();
    markDirty();
  };
  pel.dataset.auto = p.auto ? '1' : '';
  pel.dataset.strengths = p.strengths || '';
  pel.dataset.weaknesses = p.weaknesses || '';
  if (p.auto || p.strengths || p.weaknesses) {
    const info = el('div', 'caption muted');
    info.textContent = `${p.auto ? '자동 참여' : ''}${p.auto && p.strengths ? ' · ' : ''}${p.strengths ? '강점: ' + p.strengths : ''}${p.weaknesses ? ' · 약점: ' + p.weaknesses : ''}`;
    $('.p-persona', pel).before(info);
  }
  return pel;
}

function renderParticipants() {
  const box = $('#participant-list');
  box.innerHTML = '';
  const list = state.room.participants;
  list.forEach((p, i) => box.appendChild(participantEl(p, i)));
  $('#participants-count').textContent = `참가자 ${list.length}`;
  $('#save-participants').hidden = true;
  // A participant that lost its connection: one line of help and a re-check button.
  const note = $('#participant-note');
  note.innerHTML = '';
  const broken = list.filter((p) => p.enabled !== false && p.provider !== 'mock' && state.providers.some((x) => x.id === p.provider && !x.configured));
  if (broken.length) {
    const p = broken[0];
    const cli = p.provider.endsWith('-cli');
    note.appendChild(
      el('p', 'caption muted', `${p.name}${hasBatchim(p.name) ? '은' : '는'} ${cli ? `터미널에서 ${p.provider.replace(/-cli$/, '')} login을 다시 하면 돌아와요.` : '설정의 AI 연결에서 키를 넣으면 돌아와요.'}`),
    );
    const b = el('button', 'ghost', '연결 상태 확인');
    b.onclick = async () => {
      state.providers = await api('GET', '/api/providers');
      renderParticipants();
    };
    note.appendChild(b);
  }
}

$('#add-participant').onclick = () => {
  const n = $$('#participant-list .participant').length;
  const pel = participantEl({ name: `AI ${n + 1}`, provider: 'mock' }, n);
  $('#participant-list').appendChild(pel);
  $('.p-info', pel).click();
  markDirty();
};
$('#save-participants').onclick = saveParticipants;

// ---------- sessions ----------
async function loadSources() {
  const sources = await api('GET', '/api/sources');
  state.sources = sources;
  const sel = $('#source-filter');
  sel.length = 1;
  for (const s of sources) {
    const o = el('option', '', s.label);
    o.value = s.id;
    sel.appendChild(o);
  }
  const found = sources.filter((s) => s.kind !== 'upload' && s.found).length;
  sel.options[0].textContent = found ? `모든 출처 · ${found}곳` : '모든 출처';
  sel.title = sources.map((s) => `${s.found ? '찾음' : '없음'} · ${s.label}: ${s.path}`).join('\n');
}

function sessionsCaption(text) {
  $('#source-status').textContent = text;
}

// Main area of the sessions tab when no session is open: loading, nothing found, or pick one.
function showSessionsEmpty() {
  if (currentTab() !== 'sessions' || (state.sessionId && !$('#view-session').classList.contains('hidden'))) return;
  showView('sessions-empty');
  const list = state.sessionList;
  const local = (state.sources || []).filter((s) => s.kind !== 'upload').map((s) => s.label);
  if (!list) {
    $('#sessions-empty-title').textContent = '기록을 찾고 있어요';
    $('#sessions-empty-text').textContent = `${local.length ? local.join(', ') : 'AI 도구의 기록'} 폴더를 차례로 확인하는 중이에요. 찾은 세션부터 왼쪽에 바로 보여 드려요.`;
    $('#sessions-empty-actions').hidden = true;
  } else if (!list.length && !$('#session-search').value && !$('#source-filter').value) {
    $('#sessions-empty-title').textContent = '아직 찾은 대화 기록이 없어요';
    $('#sessions-empty-text').textContent = '이 컴퓨터에서 AI CLI를 쓴 기록이 없거나, 다른 곳에 저장하는 앱이에요. 기록 폴더를 직접 추가하거나 내보낸 대화 파일을 올려 주세요.';
    $('#sessions-empty-actions').hidden = false;
  } else {
    $('#sessions-empty-title').textContent = list.length ? '왼쪽에서 세션을 골라 주세요' : '찾는 세션이 없어요';
    $('#sessions-empty-text').textContent = list.length
      ? 'Claude Code, Codex, Gemini CLI 같은 도구에서 나눈 대화를 읽기 전용으로 보고, 대화방으로 가져와 이어 갈 수 있어요.'
      : '검색어나 출처를 바꿔 보세요.';
    $('#sessions-empty-actions').hidden = true;
  }
}
$('#sessions-add-folder').onclick = () => {
  state.settingsSection = 'advanced';
  switchTab('settings');
  setTimeout(() => $('#custom-sources').focus(), 50);
};

let searchTimer;
// quiet = background refresh: no loading rows, and the list is only redrawn when something changed.
let lastSessionSig = '';
let lastSessionLoad = 0;
async function loadSessions({ quiet = false } = {}) {
  const params = new URLSearchParams();
  if ($('#source-filter').value) params.set('source', $('#source-filter').value);
  if ($('#session-search').value) params.set('q', $('#session-search').value);
  const statusFilter = $('#status-filter button.active')?.dataset.status || '';
  const ul = $('#session-list');
  if (!quiet && !state.sessionList) {
    const n = (state.sources || []).filter((s) => s.kind !== 'upload').length;
    sessionsCaption(n ? `기록을 찾는 중 (${n}곳)` : '기록을 찾는 중');
    ul.innerHTML = '';
    for (let i = 0; i < 5; i++) {
      const li = el('li', 'skeleton');
      li.innerHTML = `<i style="width:${170 - i * 12}px"></i><i style="width:100px"></i>`;
      ul.appendChild(li);
    }
    showSessionsEmpty();
  }
  const all = await api('GET', `/api/sessions?${params}`);
  lastSessionLoad = Date.now();
  sessionsCaption(all.length ? '원래 도구의 상태를 실시간으로 따라가요' : '찾은 세션 0개 · 방금 확인');
  renderStatusCounts(all);
  const list = statusFilter ? all.filter((s) => s.status === statusFilter) : all;
  const sig = params + statusFilter + '|' + list.map((s) => `${s.id}:${s.messageCount}:${s.updatedAt}:${s.status}`).join(',');
  if (quiet && sig === lastSessionSig) return;
  const prev = new Map((state.sessionList || []).map((s) => [s.id, s.messageCount]));
  lastSessionSig = sig;
  state.sessionList = list;
  hints.refresh();
  const scroll = ul.scrollTop;
  ul.innerHTML = '';
  for (const s of list.slice(0, 500)) {
    const li = el('li', state.sessionId === s.id ? 'active' : '');
    li.dataset.id = s.id;
    const fresh = quiet && prev.size && prev.get(s.id) !== s.messageCount ? ' · 새 메시지' : '';
    const when = s.status === 'working' && s.lastActivityAt ? relTime(s.lastActivityAt) : relTime(s.updatedAt);
    const meta = [SOURCE_LABEL[s.source] || s.source, s.device, s.project && shortProject(s.project), when].filter(Boolean).join(' · ') + fresh;
    const metaEl = el('div', 'meta session-meta');
    const st = STATUS_TEXT[s.status] || STATUS_TEXT.saved;
    metaEl.append(el('span', `status-dot ${s.status || 'saved'}`), el('span', `status-text ${s.status || 'saved'}`, st), el('span', '', meta));
    li.append(el('div', 'name', s.title), metaEl);
    li.title = `${s.messageCount}개 메시지 · ${fmtTime(s.updatedAt)}`;
    li.onclick = () => openSession(s.id);
    ul.appendChild(li);
  }
  ul.scrollTop = scroll;
  showSessionsEmpty();
  // Keep the open session live too.
  const open = list.find((s) => s.id === state.sessionId);
  if (quiet && open && prev.get(open.id) !== open.messageCount && !$('#view-session').classList.contains('hidden')) {
    openSession(open.id, { keepScroll: true });
  }
}
$('#source-filter').onchange = () => loadSessions();
$('#session-search').oninput = () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => loadSessions(), 250);
};

// Auto-refresh: rescan local session folders every 5s while the tab is visible.
const sessionsTabActive = () => !$('#side-sessions').classList.contains('hidden');
setInterval(() => {
  if (document.visibilityState === 'visible' && sessionsTabActive()) loadSessions({ quiet: true }).catch(() => {});
  else if (sessionsTabActive() && lastSessionLoad) sessionsCaption(`${Math.round((Date.now() - lastSessionLoad) / 1000)}초 전에 새로 고침`);
}, 5000);
window.addEventListener('focus', () => sessionsTabActive() && loadSessions({ quiet: true }).catch(() => {}));

async function openSession(id, { keepScroll = false } = {}) {
  state.sessionId = id;
  $$('#session-list li').forEach((x) => x.classList.toggle('active', x.dataset.id === id));
  const s = await api('GET', `/api/sessions/${id}`);
  showView('session');
  const label = SOURCE_LABEL[s.source] || s.source;
  $('#session-title').textContent = s.title;
  const live = s.status && s.status !== 'saved';
  $('#session-meta').textContent = [label, s.project, live ? STATUS_TEXT[s.status] : null, relTime(live ? s.lastActivityAt : s.startedAt), `메시지 ${s.messageCount}개`, live ? null : '읽기 전용'].filter(Boolean).join(' · ');
  $('#session-open').hidden = !OPENABLE[s.source];
  $('#session-open').textContent = OPENABLE[s.source] ? `${OPENABLE[s.source]}에서 열기` : '원래 도구에서 열기';
  $('#session-open-hint').hidden = true;
  $('#session-meta').title = fmtTime(s.startedAt);
  const aiName = /claude/i.test(s.source) ? 'Claude' : /gemini/i.test(s.source) ? 'Gemini' : /codex|chatgpt/i.test(s.source) ? (/codex/i.test(s.source) ? 'Codex' : 'ChatGPT') : label || 'AI';
  const box = $('#session-messages');
  box.innerHTML = '';
  const msgs = [...s.messages];
  for (const m of msgs) {
    box.appendChild(
      messageEl(
        m.role === 'user'
          ? { author: { type: 'human', name: 'User' }, content: m.content }
          : { author: { type: 'import', name: aiName, source: s.source }, content: m.content },
      ),
    );
  }
  if (s.status === 'waiting') {
    box.appendChild(lineEl(null, `${subj(aiName)} 내 답을 기다려요`, OPENABLE[s.source] ? `답은 ${OPENABLE[s.source]}에서 하거나, 대화방으로 가져와 이어 가요` : '대화방으로 가져와 이어 갈 수 있어요'));
  }
  const scroller = box.parentElement;
  scroller.scrollTop = keepScroll || s.status === 'waiting' ? scroller.scrollHeight : 0;
}

$('#session-to-room').onclick = async () => {
  if (!state.sessionId) return;
  const room = await api('POST', `/api/sessions/${state.sessionId}/to-room`, {
    participants: [
      { name: 'Mock-A', provider: 'mock', model: 'echo' },
      { name: 'Mock-B', provider: 'mock', model: 'echo' },
    ],
  });
  switchTab('rooms');
  await loadRooms();
  openRoom(room.id);
};

async function uploadFile(e) {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const r = await api('POST', `/api/sessions/upload?name=${encodeURIComponent(file.name)}`, file, true);
    alert(`${r.conversations}개 대화를 가져왔어요.`);
    loadSessions();
  } catch (err) {
    alert('가져오지 못했어요: ' + err.message);
  }
  e.target.value = '';
}
$('#upload-input').onchange = uploadFile;
$('#upload-input-2').onchange = uploadFile;

// ---------- settings: left menu ----------
const SECTIONS = {
  ai: { title: 'AI 연결', desc: '내 구독 계정으로 로그인하거나 키를 넣어 연결해요. AI마다 쓸 모델도 여기서 골라요.', action: '다시 확인' },
  skills: { title: '스킬', desc: 'AI들이 필요할 때 꺼내 쓰는 지식 묶음이에요. 켜 둔 AI에게는 이름과 한 줄 설명만 가고, 본문은 필요할 때만 읽어요.', action: '스킬 가져오기', primary: true },
  instructions: { title: '지침', desc: '모든 방에 같이 가는 지침이에요. 방에서 정한 규칙과 겹치면 방이 이겨요.' },
  sync: { title: '계정 · 기기 동기화', desc: '컴퓨터가 꺼져 있어도 휴대폰과 다른 컴퓨터에서 하던 대화를 이어가요.' },
  notify: { title: '알림', desc: 'AI가 내 답을 기다리거나 맡긴 일이 끝나면 알려 드려요.', action: '알림 보내 보기' },
  keys: { title: '방 주소와 보안', desc: 'AI가 방에 직접 들어오는 주소와 키를 한곳에서 봐요.', action: '모두 끊기', danger: true },
  work: { title: '실제 작업 모드', desc: '허락한 폴더 안에서만 AI가 파일을 고칠 수 있게 해요. 기본은 꺼져 있고, 그때 AI는 대화만 해요.' },
  advanced: { title: '고급 설정', desc: '키와 주소를 직접 넣거나, 목록에 없는 앱의 세션 폴더를 추가해요.' },
};
function showSettingsSection(section) {
  state.settingsSection = section;
  $$('#settings-nav li').forEach((li) => li.classList.toggle('active', li.dataset.section === section));
  for (const k of Object.keys(SECTIONS)) $(`#set-${k}`).classList.toggle('hidden', k !== section);
  $('#set-hook').classList.add('hidden');
  const s = SECTIONS[section];
  $('#settings-title').textContent = s.title;
  $('#settings-desc').textContent = s.desc;
  $('#setup-refresh').hidden = !s.action;
  if (s.action) $('#setup-refresh').textContent = s.action;
  $('#setup-refresh').className = s.primary ? 'primary' : s.danger ? 'ghost danger-outline' : 'ghost';
  if (section === 'skills') {
    skillUi.open = null;
    loadSkills();
  } else $('#skill-detail').hidden = true;
  if (section === 'ai') loadSetup().then(loadHooks);
  if (section === 'instructions') loadInstructions();
  if (section === 'notify') loadNotify();
  if (section === 'work') loadWork();
  if (section === 'keys') loadAllKeys();
  if (section === 'sync') loadSync().then((x) => x.signedIn && loadSyncDevices());
  if (section === 'advanced') loadSettings();
}
$$('#settings-nav li').forEach((li) => (li.onclick = () => showSettingsSection(li.dataset.section)));
$('#setup-refresh').onclick = () => {
  if (state.settingsSection === 'notify') return testNotify();
  if (state.settingsSection === 'keys') return revokeAllKeys();
  if (state.settingsSection === 'skills') return skillDetailOpen() ? checkSkillUpdate() : openSkillImport();
  return loadSetup({ fresh: true });
};

// ---------- 지침 (Figma v0.3.0 26·27): 내 기본 지침, AI별 기본 지침, 방 예외 ----------
// GET /api/instructions → { global, ais: [{ name, via, connected, rooms, text }] }. Shared settings: they sync.
const INSTR = { data: null, ai: null };
async function fetchInstructions() {
  INSTR.data = await api('GET', '/api/instructions');
  return INSTR.data;
}
const instrCount = (v, max) => `${ruleLines(v).length}줄 · ${String(v || '').length.toLocaleString()} / ${max.toLocaleString()}자`;
const aiInstrOf = (name) => (INSTR.data?.ais || []).find((a) => a.name.toLowerCase() === String(name || '').toLowerCase())?.text || '';
const josa = (name, withBatchim, without) => {
  const c = String(name || '').trim().slice(-1).charCodeAt(0);
  const has = c >= 0xac00 && c <= 0xd7a3 ? (c - 0xac00) % 28 !== 0 : /[lmnr]$/i.test(String(name || '').trim());
  return name + (has ? withBatchim : without);
};
async function loadInstructions() {
  try {
    await fetchInstructions();
  } catch (e) {
    $('#instr-global-msg').textContent = '지침을 불러오지 못했어요: ' + e.message;
    $('#instr-global-msg').hidden = false;
    return;
  }
  $('#instr-global').value = INSTR.data.global || '';
  countInstrGlobal();
  renderInstrAis();
  updateInstrNav();
}
function countInstrGlobal() {
  $('#instr-global-count').textContent = `${instrCount($('#instr-global').value, 1000)} · 모든 방의 모든 AI가 받아요`;
}
function updateInstrNav() {
  const d = INSTR.data;
  if (!d) return;
  const withText = d.ais.filter((a) => a.text).length;
  const parts = [ruleLines(d.global).length ? `내 기본 지침 ${ruleLines(d.global).length}줄` : '', d.ais.length ? `AI ${d.ais.length}명 중 ${withText}명 있음` : ''];
  $('#nav-instructions-meta').textContent = parts.filter(Boolean).join(' · ') || '아직 없어요';
}
function renderInstrAis() {
  const list = $('#instr-ai-list');
  list.innerHTML = '';
  const ais = INSTR.data?.ais || [];
  if (!ais.length) {
    list.appendChild(el('p', 'caption muted', '연결한 AI가 아직 없어요. 설정 › AI 연결에서 연결하면 여기 보여요.'));
    return;
  }
  for (const a of ais) {
    const wrap = el('div', 'ai-item');
    const row = el('button', 'ai-row');
    row.type = 'button';
    const text = el('div', 'text');
    const line = el('div', 'line');
    line.appendChild(el('span', 'name', a.name));
    line.appendChild(el('span', `caption ${a.text ? 'ok' : 'muted'}`, a.text ? '모든 방' : '없음'));
    text.appendChild(line);
    text.appendChild(el('div', 'caption muted', a.text ? ruleLines(a.text)[0] : ruleLines(INSTR.data.global).length ? '아직 없어요. 내 기본 지침만 받아요' : '아직 없어요'));
    row.appendChild(text);
    row.appendChild(el('span', 'cost caption muted', a.text ? instrCount(a.text, 800) : '추가'));
    row.appendChild(el('span', 'chev', '›'));
    row.onclick = () => openInstrAi(a);
    wrap.appendChild(row);
    list.appendChild(wrap);
  }
}
$('#instr-global').addEventListener('input', countInstrGlobal);
$('#instr-global-save').onclick = async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  try {
    await api('PUT', '/api/instructions', { global: $('#instr-global').value });
    $('#instr-global-msg').textContent = '저장했어요. 다음 답부터 모든 방의 AI가 따라요.';
    $('#instr-global-msg').hidden = false;
    await loadInstructions();
    renderInstrBlock();
  } catch (err) {
    $('#instr-global-msg').textContent = '저장하지 못했어요: ' + err.message;
    $('#instr-global-msg').hidden = false;
  } finally {
    btn.disabled = false;
  }
};

// 26-1: one AI's 기본 지침, with what that AI gets in every room.
function renderInstrAiPreview() {
  const a = INSTR.ai;
  const mine = ruleLines(INSTR.data?.global).length;
  const own = ruleLines($('#instr-ai-input').value).length;
  const ol = $('#instr-ai-preview');
  ol.innerHTML = '';
  const rows = [
    ['1', '기본 안내와 보안 규칙', '항상'],
    ['3', '내 기본 지침', mine ? `${mine}줄 · 설정 › 지침` : '없음'],
    ['4', `${a.name} 기본 지침`, own ? `${own}줄 · 지금 고치는 중` : '지금 고치는 중', true],
    ['6', '방 규칙 · 진행 지침', '방마다 달라요'],
  ];
  for (const [n, title, note, hl] of rows) {
    const li = el('li', hl ? 'hl' : '');
    li.appendChild(el('span', 'n', n));
    const body = el('span');
    body.appendChild(el('span', 'strong', title));
    body.appendChild(el('span', 'caption note' + (hl ? '' : ' muted'), note));
    li.appendChild(body);
    ol.appendChild(li);
  }
}
function openInstrAi(a) {
  INSTR.ai = a;
  $('#instr-ai-title').textContent = `${a.name} 기본 지침`;
  $('#instr-ai-sub').textContent = `${josa(a.name, '이', '가')} 들어간 모든 방에서 받아요. 방 규칙과 겹치면 방 규칙을 따라요.`;
  $('#instr-ai-label').textContent = `${a.name}에게만`;
  $('#instr-ai-preview-title').textContent = `${josa(a.name, '이', '가')} 받는 지침`;
  $('#instr-ai-input').value = a.text || '';
  $('#instr-ai-count').textContent = instrCount(a.text || '', 800);
  $('#instr-ai-clear').hidden = !a.text;
  $('#instr-ai-error').hidden = true;
  renderInstrAiPreview();
  $('#instr-ai-dialog').showModal();
  $('#instr-ai-input').focus();
}
$('#instr-ai-input').addEventListener('input', () => {
  $('#instr-ai-count').textContent = instrCount($('#instr-ai-input').value, 800);
  renderInstrAiPreview();
});
async function saveInstrAi(text) {
  try {
    await api('PUT', '/api/instructions', { ai: { [INSTR.ai.name]: text } });
    $('#instr-ai-dialog').close();
    await loadInstructions();
    renderInstrBlock();
  } catch (err) {
    $('#instr-ai-error').textContent = '저장하지 못했어요: ' + err.message;
    $('#instr-ai-error').hidden = false;
  }
}
$('#instr-ai-save').onclick = () => saveInstrAi($('#instr-ai-input').value);
$('#instr-ai-clear').onclick = () => saveInstrAi('');

// 27: this room's exceptions to 내 기본 지침, inside the room rules dialog.
function rulesInstrMode() {
  return $('input[name="instr-mode"]:checked')?.value || 'follow';
}
function renderRulesExceptions() {
  const r = state.room;
  if (!r) return;
  const lines = ruleLines(INSTR.data?.global);
  $('#instr-room-none').hidden = !!lines.length || !INSTR.data;
  $('#instr-room-mode').hidden = !lines.length;
  const mode = r.instructionsMode || 'follow';
  for (const input of $$('input[name="instr-mode"]')) input.checked = input.value === mode;
  const skip = new Set(r.instructionsSkip || []);
  const box = $('#instr-room-lines');
  box.innerHTML = '';
  for (const l of lines) {
    const label = el('label', 'toggle');
    const input = el('input');
    input.type = 'checkbox';
    input.setAttribute('role', 'switch');
    input.checked = !skip.has(l);
    input.dataset.line = l;
    label.appendChild(input);
    label.appendChild(el('span', 'track'));
    label.appendChild(el('span', '', l));
    box.appendChild(label);
  }
  box.hidden = mode !== 'some';
  const names = [...new Set(r.participants.filter((p) => aiInstrOf(p.llm || p.name)).map((p) => p.llm || p.name))];
  $('#instr-room-ai').checked = r.aiInstructions !== false;
  $('#instr-room-ai-label').textContent = names.length ? `${names.join(' · ')}의 기본 지침 따르기` : 'AI별 기본 지침 따르기 · 이 방 AI에게는 아직 없어요';
}
for (const input of $$('input[name="instr-mode"]')) input.addEventListener('change', () => ($('#instr-room-lines').hidden = rulesInstrMode() !== 'some'));
$('#instr-room-open').onclick = () => {
  $('#rules-dialog').close();
  switchTab('settings');
  showSettingsSection('instructions');
};
function rulesExceptionsPatch() {
  if (!INSTR.data) return {};
  const patch = { aiInstructions: $('#instr-room-ai').checked };
  if (!ruleLines(INSTR.data.global).length) return patch;
  patch.instructionsMode = rulesInstrMode();
  patch.instructionsSkip = patch.instructionsMode === 'some' ? $$('#instr-room-lines input').filter((i) => !i.checked).map((i) => i.dataset.line) : [];
  return patch;
}

// 27-1: the room panel says how much of 내 기본 지침 this room follows.
function renderInstrBlock() {
  const r = state.room;
  if (!r) return;
  if (!INSTR.data) {
    fetchInstructions().then(renderInstrBlock, () => {});
    return;
  }
  const lines = ruleLines(INSTR.data.global);
  const names = [...new Set(r.participants.filter((p) => aiInstrOf(p.llm || p.name)).map((p) => p.llm || p.name))];
  $('#instr-block').hidden = !lines.length && !names.length;
  const mode = r.instructionsMode || 'follow';
  const skip = new Set(r.instructionsSkip || []);
  const kept = mode === 'off' ? 0 : mode === 'some' ? lines.filter((l) => !skip.has(l)).length : lines.length;
  $('#instr-block-label').textContent = !lines.length
    ? '내 기본 지침 · 없음'
    : mode === 'off'
      ? '내 기본 지침 · 이 방에서는 꺼 뒀어요'
      : kept === lines.length
        ? `내 기본 지침 · ${lines.length}줄 모두 따라요`
        : `내 기본 지침 · ${lines.length}줄 중 ${kept}줄 따라요`;
  const list = $('#instr-block-list');
  list.innerHTML = '';
  for (const l of lines) list.appendChild(el('li', mode === 'off' || (mode === 'some' && skip.has(l)) ? 'off' : '', l));
  $('#instr-block-meta').textContent = r.aiInstructions === false ? 'AI별 기본 지침은 이 방에서 꺼 뒀어요' : names.length ? `AI별 기본 지침도 따라요 · ${names.join(', ')}` : '';
}
$('#edit-instr-room').onclick = () => openRules();

// ---------- settings: advanced ----------
async function loadSettings() {
  const s = await api('GET', '/api/settings');
  $('#custom-sources').value = (s.CUSTOM_SOURCES || []).map((c) => `${c.label} | ${c.path}`).join('\n');
  for (const input of $$('#settings-form input')) {
    input.value = s[input.name] || '';
    if (s[input.name + '_fromEnv']) input.placeholder = '환경 변수에서 사용 중';
  }
  state.providers = await api('GET', '/api/providers');
  const ul = $('#provider-status');
  ul.innerHTML = '';
  for (const p of state.providers) {
    const li = el('li');
    li.appendChild(el('span', '', `${p.label}${p.defaultModel ? `  ·  기본 모델 ${p.defaultModel}` : ''}`));
    if (p.free) li.appendChild(el('span', 'caption muted', '무료 가능'));
    li.appendChild(el('span', `caption ${p.configured ? 'ok' : 'muted'}`, p.configured ? '사용 가능' : '연결 안 됨'));
    ul.appendChild(li);
  }
}
$('#settings-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = Object.fromEntries(new FormData(e.target));
  body.CUSTOM_SOURCES = $('#custom-sources')
    .value.split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [a, b] = line.includes('|') ? line.split('|') : ['', line];
      return { label: a.trim(), path: b.trim() };
    });
  try {
    await api('PUT', '/api/settings', body);
  } catch (err) {
    return alert(err.message);
  }
  loadSources();
  state.modelCache = {};
  $('#settings-saved').textContent = '저장했어요';
  setTimeout(() => ($('#settings-saved').textContent = ''), 1500);
  loadSettings();
});

// ---------- account sync ----------
let syncChangedAt; // undefined until the first poll
const KEY_NAMES = { ANTHROPIC_API_KEY: 'Claude API', OPENAI_API_KEY: 'OpenAI API', GEMINI_API_KEY: 'Gemini', OPENROUTER_API_KEY: 'OpenRouter', GROQ_API_KEY: 'Groq', HF_TOKEN: 'Hugging Face', EXAONE_API_KEY: '엑사원', NVIDIA_API_KEY: 'NVIDIA NIM' };
const keyNames = (keys) => keys.map((k) => KEY_NAMES[k.key] || k.key).join(', ');
let syncInfo = null;
let syncDevices = []; // GET /api/sync/devices, for the last-seen times
async function loadSync() {
  const s = (syncInfo = await api('GET', '/api/sync'));
  const waiting = !!s.lastError;
  const n = s.live?.devices.length || syncDevices.length;
  $('#nav-sync-meta').textContent = !s.signedIn ? '로그인하지 않음' : waiting ? '연결을 기다리는 중' : `${s.username}${n ? ` · 기기 ${n}대` : ''}`;
  $('#sync-out').classList.toggle('hidden', s.signedIn);
  $('#sync-in').classList.toggle('hidden', !s.signedIn);
  $('#sync-guide-store').textContent = s.signedIn && s.ownServer ? `직접 띄운 서버(${s.server.replace(/\/$/, '')})에 잠긴 채로 보관돼요. 그 서버가 꺼지면 동기화도 멈춰요.` : '항상 켜져 있는 허브에 잠긴 채로 보관돼요. 휴대폰은 이 컴퓨터를 거치지 않고 바로 받아요.';
  if (!s.signedIn) return s;
  $('#sync-user').textContent = s.username;
  const signedOut = /로그인해 주세요/.test(s.lastError || '');
  $('#sync-state').textContent = waiting ? (signedOut ? '로그인이 끊겼어요' : '기다리는 중') : '맞춰짐';
  $('#sync-state').style.color = waiting ? 'var(--warning)' : 'var(--success)';
  $('#sync-status').textContent = signedOut
    ? s.lastError
    : waiting
      ? `${s.ownServer ? '서버' : '허브'}에 닿지 않아요. 대화는 이 컴퓨터에 그대로 저장되고, 연결되면 저절로 보내요.`
      : [s.lastSyncAt ? `${relTime(s.lastSyncAt)} 맞췄어요` : '아직 맞추기 전이에요', `대화방 ${s.rooms}개`, s.pending ? `보낼 변경 ${s.pending}개` : ''].filter(Boolean).join(' · ');
  $('#sync-now').textContent = waiting ? '다시 시도' : '지금 맞추기';
  for (const k of ['answer', 'approve', 'secrets', 'sessions']) $(`#sync-opt-${k}`).checked = s.options[k];
  const me = s.live?.devices.find((d) => d.me);
  const ready = (me?.ais || []).filter((a) => a.state === 'ready').map((a) => a.name);
  $('#sync-answer-box').hidden = !s.live;
  $('#sync-answer-desc').textContent = !s.options.answer
    ? '꺼 두면 휴대폰에서는 API 키로 연결한 AI만 답해요.'
    : `이 컴퓨터에 로그인한 ${ready.length ? `${ready.join(', ')} 구독으로` : 'AI로'} 답해요. 내 휴대폰에서 물을 때만 답해요.`;
  const sent = s.keys.filter((k) => k.sent);
  const kept = s.keys.filter((k) => !k.sent);
  $('#sync-keys-desc').textContent = !s.options.secrets
    ? '꺼져 있어요. 켜면 컴퓨터가 꺼져도 휴대폰에서 같은 AI가 답해요.'
    : sent.length
      ? `${keyNames(sent)} 키를 보냈어요.${kept.length ? ` ${keyNames(kept)} 키는 이 컴퓨터에만 있어요.` : ''}`
      : '보낸 키가 없어요. 다른 기기에서 보낸 키는 여기서도 써요.';
  $('#sync-keys-pick').hidden = !s.options.secrets || !s.keys.length;
  renderSyncDevices();
  return s;
}
async function loadSyncDevices() {
  try {
    syncDevices = (await api('GET', '/api/sync/devices')).devices;
  } catch {
    syncDevices = [];
  }
  renderSyncDevices();
}
// Live list from the hub when it is connected, else the last list the server gave.
function renderSyncDevices() {
  const box = $('#sync-devices');
  const live = syncInfo?.live?.state === 'connected' ? syncInfo.live.devices : null;
  const list = syncDevices.length ? syncDevices.map((d) => ({ ...d, ...(live?.find((x) => x.id === d.id) || {}), current: d.current })) : (live || []).map((d) => ({ ...d, current: d.me }));
  list.sort((a, b) => !!b.current - !!a.current || !!b.online - !!a.online);
  $('#sync-devices-title').textContent = list.length ? `기기 ${list.length}대` : '기기';
  box.innerHTML = '';
  if (!list.length) box.appendChild(el('p', 'caption muted', '기기 목록은 연결되면 보여요.'));
  for (const d of list) {
    const row = el('div', 'sync-row');
    const text = el('div', 'grow');
    const head = el('div');
    head.appendChild(el('span', 'strong', d.name));
    const phone = d.role === 'phone';
    if (live) {
      const st = el('span', 'caption', ` ${d.online ? (phone ? '앱 열려 있음' : '켜져 있음') : phone ? '앱 닫힘' : '꺼짐'}`);
      st.style.color = d.online ? 'var(--success)' : phone ? 'var(--muted)' : 'var(--warning)';
      head.appendChild(st);
    }
    text.appendChild(head);
    const busy = d.busy?.[0];
    const asker = busy && list.find((x) => x.id === busy.for)?.name;
    const aiName = busy && (d.ais.find((a) => a.id === busy.ai)?.name || 'AI');
    const meta = busy
      ? `${asker || '휴대폰'}에서 온 질문에 ${subj(aiName)} 답하는 중`
      : d.current ? '지금 쓰는 기기'
      : d.online ? '지금 연결되어 있어요'
      : `${relTime(d.lastSeenAt || d.createdAt)}까지 연결되어 있었어요`;
    text.appendChild(el('div', 'caption muted', meta));
    row.appendChild(text);
    if (d.current && busy) {
      const b = el('button', 'secondary', '멈추기');
      b.onclick = async () => {
        await api('POST', '/api/sync/answers/stop').catch((err) => alert(err.message));
        loadSync();
      };
      row.appendChild(b);
    } else if (!d.current) {
      const b = el('button', 'ghost', '내보내기');
      b.onclick = async () => {
        if (!confirm(`${d.name} 기기를 내보낼까요? 그 기기는 로그아웃되고, 그 안의 대화는 그대로 남아요.`)) return;
        await api('DELETE', `/api/sync/devices/${d.id}`).catch((err) => alert(err.message));
        loadSyncDevices();
      };
      row.appendChild(b);
    }
    box.appendChild(row);
  }
}
let syncOwn = false;
$('#sync-own').onclick = () => {
  syncOwn = !syncOwn;
  $('#sync-own').setAttribute('aria-expanded', syncOwn);
  for (const x of $$('#sync-form [data-own]')) x.hidden = !syncOwn;
  for (const x of $$('#sync-form [data-hub]')) x.hidden = syncOwn;
  $('#sync-form').server.required = syncOwn;
  $('#sync-form-title').textContent = syncOwn ? '직접 띄운 서버 쓰기' : '로그인';
  $('#sync-form-desc').textContent = syncOwn ? '이 서버가 꺼지면 동기화도 멈춰요. 이 컴퓨터에서 띄웠다면 컴퓨터가 켜져 있을 때만 돼요.' : '아이디와 비밀번호만 있으면 돼요. 서버 주소는 넣지 않아요.';
  $('#sync-login').textContent = syncOwn ? '이 서버로 로그인' : '로그인';
  $('#sync-own-title').textContent = syncOwn ? '기본 허브로 돌아가기' : '직접 띄운 서버 쓰기';
  $('#sync-own-desc').textContent = syncOwn ? '주소 없이 아이디와 비밀번호만으로 로그인해요.' : '내 컴퓨터나 회사 서버를 저장소로 쓰고 싶을 때만 열어 보세요.';
};
// 33-2: which keys go to the phone. Paid ones start off.
function pickSyncKeys() {
  const list = $('#sync-keys-list');
  list.innerHTML = '';
  const boxes = [];
  const count = () => {
    const n = boxes.filter((b) => b.checked).length;
    $('#sync-keys-send').textContent = n ? `고른 키 ${n}개 보내기` : '저장';
  };
  for (const k of syncInfo.keys) {
    const row = el('label', 'sync-row');
    const text = el('span', 'grow');
    text.appendChild(el('span', 'strong', KEY_NAMES[k.key] || k.key));
    text.appendChild(el('span', 'caption muted', k.paid ? '유료 · 휴대폰에서 쓴 만큼도 결제돼요' : '무료 키'));
    const t = el('span', 'toggle');
    const input = Object.assign(document.createElement('input'), { type: 'checkbox', checked: k.on, value: k.key });
    input.setAttribute('role', 'switch');
    input.onchange = count;
    boxes.push(input);
    t.append(input, el('span', 'track'), el('span', 'onoff'));
    row.append(text, t);
    list.appendChild(row);
  }
  count();
  $('#sync-keys-send').onclick = async () => {
    $('#sync-keys-dialog').close();
    await api('PUT', '/api/sync/options', { secrets: true, secretKeys: boxes.filter((b) => b.checked).map((b) => b.value) }).catch((err) => alert(err.message));
    loadSync();
  };
  $('#sync-keys-dialog').showModal();
}
$('#sync-keys-pick').onclick = (e) => {
  e.preventDefault();
  pickSyncKeys();
};
$('#sync-keys-dialog').addEventListener('close', () => loadSync());
$('#sync-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const action = e.submitter?.dataset.action || 'login';
  const body = Object.fromEntries(new FormData(e.target));
  if (!syncOwn) {
    delete body.server;
    delete body.invite;
  }
  $('#sync-msg').className = 'caption muted';
  $('#sync-msg').textContent = action === 'signup' ? '계정 만드는 중… (키 생성에 몇 초 걸려요)' : '로그인 중…';
  try {
    await api('POST', `/api/sync/${action}`, body);
    e.target.password.value = '';
    $('#sync-msg').textContent = '';
    await loadSync();
    loadSyncDevices();
    loadRooms();
  } catch (err) {
    $('#sync-msg').className = 'caption danger';
    $('#sync-msg').textContent = /fetch failed|ENOTFOUND|ECONNREFUSED/i.test(err.message) ? `${syncOwn ? '이 서버' : '허브'}에 닿지 않아요. ${syncOwn ? '주소를' : '인터넷 연결을'} 확인하고 다시 해 주세요.` : err.message;
  }
});
$('#sync-password-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!confirm('비밀번호를 바꾸면 다른 기기는 모두 로그아웃돼요. 계속할까요?')) return;
  $('#sync-password-msg').textContent = '바꾸는 중…';
  try {
    await api('POST', '/api/sync/password', Object.fromEntries(new FormData(e.target)));
    e.target.reset();
    $('#sync-password-msg').textContent = '바꿨어요. 다른 기기에서 새 비밀번호로 다시 로그인하세요';
    loadSync();
    loadSyncDevices();
  } catch (err) {
    $('#sync-password-msg').textContent = err.message;
  }
});
$('#sync-now').onclick = async () => {
  $('#sync-status').textContent = '맞추는 중…';
  await api('POST', '/api/sync/now').catch((err) => alert(err.message));
  await loadSync();
  loadRooms();
  loadSyncDevices();
};
$('#sync-logout').onclick = async () => {
  if (!confirm('이 기기에서 로그아웃할까요? 이 기기의 대화는 그대로 남고, 더 이상 다른 기기와 주고받지 않아요.')) return;
  await api('POST', '/api/sync/logout');
  loadSync();
};
for (const k of ['answer', 'approve', 'sessions', 'secrets']) {
  $(`#sync-opt-${k}`).onchange = async (e) => {
    if (k === 'secrets' && e.target.checked && syncInfo?.keys.length) return pickSyncKeys(); // choose first (33-2)
    await api('PUT', '/api/sync/options', { [k]: e.target.checked }).catch((err) => alert(err.message));
    loadSync();
  };
}
// Pick up rooms created or changed on other devices.
setInterval(async () => {
  if (document.visibilityState !== 'visible') return;
  const s = await api('GET', '/api/sync').catch(() => null);
  if (!s?.signedIn) return;
  if (syncChangedAt !== undefined && s.changedAt !== syncChangedAt) loadRooms();
  syncChangedAt = s.changedAt;
  if (!$('#view-settings').classList.contains('hidden') && state.settingsSection === 'sync') loadSync();
}, 5000);

// ---------- first-launch tour ----------
// Hints that point at the next action should stay hidden while body[data-tour="on"] (see tour.js).
const tour = createTour({ onBeforeStart: () => currentTab() !== 'rooms' && switchTab('rooms') });
$('#replay-tour').onclick = () => tour.start();

// ---------- boot ----------
(async () => {
  state.providers = await api('GET', '/api/providers');
  renderStart();
  api('GET', '/api/setup').then((items) => {
    state.setup = items;
    hints.refresh();
  }).catch(() => {});
  await loadRooms();
  loadSources();
  loadSync().catch(() => {});
  // First launch: show the short coach-mark tour once (remembered on this computer).
  if (!isTourDone()) tour.start();
  state.booted = true;
  hints.refresh();
})();

// ---------- AI 연결 도우미 ----------
const aiFilter = { tab: 'all', query: '', open: null };
const COST_LABEL = { free: '무료', 'free-quota': '무료 (사용량 제한)', paid: '유료' };
const STATUS_LABEL = { ready: '사용 가능', 'needs-login': '로그인 필요', 'needs-subscription': '구독 필요', 'needs-key': '키 필요', 'needs-setup': '모델 필요', 'not-installed': '설치 필요', ended: '로그인 종료' };

// ---------- account login: Muse Code (Figma v0.3.0 30–31) ----------
const refillText = (t, short) => {
  if (!t) return '';
  const d = new Date(t);
  const time = d.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: short && !d.getMinutes() ? undefined : '2-digit' });
  const day = d.toDateString() === new Date().toDateString() ? '' : `${d.toLocaleDateString('ko-KR', { weekday: short ? 'short' : 'long' })} `;
  return ` · ${day}${time}에 다시 채워져요`;
};
function meter(percent) {
  const bar = el('span', 'meter' + (percent >= 80 ? ' high' : ''));
  const fill = el('span');
  fill.style.width = `${Math.min(100, percent)}%`;
  bar.appendChild(fill);
  return bar;
}

function museAccountRow(item) {
  const row = el('div', 'ai-item account-row');
  const text = el('div', 'text');
  const line = el('div', 'line');
  const ready = item.status === 'ready';
  const label = ready ? '연결됨' : item.status === 'needs-subscription' ? '구독 필요' : item.expired ? '다시 로그인 필요' : '로그인 안 됨';
  line.append(el('span', 'name', item.name), el('span', `caption ${ready ? 'ok' : item.expired || item.status === 'needs-subscription' ? 'warn' : 'muted'}`, label));
  text.appendChild(line);
  const plan = item.usage?.plan ? `${item.usage.plan} 구독 · ` : '';
  text.appendChild(el('div', 'caption muted', ready
    ? `Meta 공식 로그인 · ${plan}Muse Code 구독 한도에서 나가요`
    : item.status === 'needs-subscription' ? '로그인은 됐는데 Muse Code 구독이 없어요. 구독하고 돌아와서 "다시 확인"을 누르면 바로 쓸 수 있어요.'
      : item.expired ? '로그인이 끝났어요. 다시 로그인할 때까지 이 AI는 방에서 쉬어요.' : item.method));
  const { window: win, weekly } = item.usage || {};
  if (ready && (win || weekly)) {
    const use = el('div', 'usage-line caption muted');
    if (win) use.append(meter(win.percent), el('span', '', `5시간 ${win.percent}%`));
    if (weekly) use.append(meter(weekly.percent), el('span', '', `이번 주 ${weekly.percent}%${refillText(weekly.resetsAt, true)}`));
    text.appendChild(use);
  }
  row.appendChild(text);
  if (ready) {
    const add = el('button', 'ghost', '대화방에 넣기');
    if (state.room) {
      add.title = `"${state.room.title}" 방에 넣어요`;
      add.onclick = async () => {
        if (await addToCurrentRoom(item)) add.textContent = '넣었어요';
      };
      row.appendChild(add);
    }
    const model = el('button', 'secondary model-button', `모델 · ${museModelName(item.model)}`);
    model.onclick = openMuseModel;
    row.appendChild(model);
  } else if (item.status === 'needs-subscription') {
    const a = el('a', 'button primary', '구독 보기');
    a.href = 'https://accountscenter.meta.com/';
    a.target = '_blank';
    a.rel = 'noopener';
    row.appendChild(a);
  } else {
    const b = el('button', 'primary', item.expired ? '다시 로그인' : 'Meta로 로그인');
    b.onclick = startMuseLogin;
    row.appendChild(b);
  }
  return row;
}

let museTimer = null;
let museOpened = '';
function renderMuseLogin(s) {
  const failed = s.step === 'error';
  const installing = s.step === 'install' && s.installing;
  $('#muse-login-title').textContent = failed ? '로그인하지 못했어요' : 'Meta로 로그인';
  $('#muse-login-desc').textContent = failed ? '다시 하면 새 코드가 나와요.'
    : installing ? '이 컴퓨터에 Muse Code가 없어서 먼저 설치해요. 끝나면 Meta 공식 로그인 창이 열려요.'
      : '브라우저에 Meta 공식 로그인 창을 열어요. 거기서 코드를 확인하고 승인을 누르면 여기로 돌아와요.';
  const at = { install: 0, browser: 1, check: 2, done: 3 }[s.step] ?? (s.url ? 1 : s.installing ? 0 : 1);
  const steps = [
    installing ? ['Muse Code 설치 중', 'Meta 공식 설치 파일을 받고 있어요. 용량이 커서(약 500MB) 몇 분 걸려요.'] : ['Muse Code 확인', at > 0 ? '이 컴퓨터에 있어요.' : '이 컴퓨터에 있는지 보고, 없으면 앱이 설치해요.'],
    ['브라우저에서 로그인', failed && at === 1 ? s.error : s.code ? `창에 뜬 코드가 ${s.code}와 같으면 승인을 눌러 주세요.` : at > 1 ? '승인했어요.' : at === 1 ? '로그인 창을 준비하고 있어요.' : '설치가 끝나면 로그인 창이 열려요.'],
    ['연결 확인', '구독과 사용량을 읽어 오면 끝나요.'],
  ];
  if (failed && at === 0) steps[0][1] = s.error;
  const box = $('#muse-login-steps');
  box.innerHTML = '';
  steps.forEach(([name, desc], i) => {
    const li = el('li', i > at ? 'later' : '');
    const bad = failed && i === at;
    li.appendChild(el('span', `mark ${bad ? 'warn' : i < at ? 'ok' : i === at ? 'accent' : 'muted'}`, bad ? '!' : i < at ? '✓' : String(i + 1)));
    const t = el('div');
    t.append(el('div', 'strong', name), el('div', 'caption muted', desc));
    li.appendChild(t);
    box.appendChild(li);
  });
  $('#muse-login-open').hidden = !(s.step === 'browser' && s.url);
  if (s.url) $('#muse-login-open').href = s.url;
  $('#muse-login-retry').hidden = !failed;
}
async function pollMuseLogin() {
  clearTimeout(museTimer);
  const dialog = $('#muse-login');
  if (!dialog.open) return;
  const s = await api('GET', '/api/accounts/muse-cli/login').catch(() => null);
  if (!dialog.open) return;
  if (s) {
    renderMuseLogin(s);
    // A browser may block this one; "로그인 창 열기" stays on the dialog.
    if (s.step === 'browser' && s.url && museOpened !== s.url) {
      museOpened = s.url;
      window.open(s.url, '_blank', 'noopener');
    }
    if (s.step === 'done') {
      dialog.close('done');
      return loadSetup();
    }
    if (s.step === 'error' || s.step === 'idle') return;
  }
  museTimer = setTimeout(pollMuseLogin, 1000);
}
async function startMuseLogin() {
  const s = await api('POST', '/api/accounts/muse-cli/login', {});
  renderMuseLogin(s);
  if (!$('#muse-login').open) {
    $('#muse-login').returnValue = '';
    $('#muse-login').showModal();
  }
  pollMuseLogin();
}
$('#muse-login-retry').onclick = startMuseLogin;
$('#muse-login').addEventListener('close', () => {
  clearTimeout(museTimer);
  if ($('#muse-login').returnValue !== 'done') api('DELETE', '/api/accounts/muse-cli/login').catch(() => {});
});

async function openMuseModel() {
  const d = await api('GET', '/api/accounts/muse-cli');
  const plan = d.usage?.plan ? ` · ${d.usage.plan} 구독` : '';
  $('#muse-model-desc').textContent = `Meta 공식 로그인${plan}. 여기서 고른 모델이 모든 방의 기본이에요.`;
  const choices = museChoices(d.models);
  const box = $('#muse-models');
  box.innerHTML = '';
  const spark = choices.find((c) => c.family === 'spark')?.id;
  const current = d.model || spark || '';
  const rows = d.models.length ? choices : [{ id: '', name: 'Muse Code 기본 모델', desc: '모델 목록을 읽지 못했어요. Muse Code가 정한 모델을 써요.', only: true }];
  if (current && !rows.some((r) => r.id === current)) rows.push({ id: current, name: museModelName(current), desc: '지금 쓰는 모델' });
  for (const c of rows) {
    const missing = !c.id && !c.only;
    const label = el('label', 'radio' + (missing ? ' dim' : ''));
    const input = el('input');
    Object.assign(input, { type: 'radio', name: 'muse-model', value: c.id, checked: !missing && c.id === current, disabled: missing });
    const t = el('span');
    t.append(el('span', 'r-title', c.name), el('span', 'caption muted', missing ? (c.family === 'wonder' ? '이 계정에서는 아직 못 써요. 한국은 Meta가 아직 열지 않았어요' : '이 계정에서는 쓸 수 없어요') : c.desc));
    label.append(input, t);
    box.appendChild(label);
  }
  const usage = $('#muse-usage');
  usage.innerHTML = '';
  for (const [b, name] of [[d.usage?.window, '5시간 한도'], [d.usage?.weekly, '이번 주']]) {
    if (!b) continue;
    const r = el('div', 'usage-row');
    r.append(el('span', '', name), el('span', 'caption muted', `${b.percent}%${refillText(b.resetsAt)}`), meter(b.percent));
    usage.appendChild(r);
  }
  if (!usage.children.length) usage.appendChild(el('p', 'caption muted', '사용량을 읽지 못했어요. 잠시 뒤에 다시 열어 보세요.'));
  $('#muse-alert').checked = d.alert;
  $('#muse-training').checked = d.training;
  $('#muse-model').showModal();
}
$('#muse-model-save').onclick = async () => {
  await api('PUT', '/api/accounts/muse-cli', { model: $('#muse-models input:checked')?.value || '', alert: $('#muse-alert').checked, training: $('#muse-training').checked });
  $('#muse-model').close();
  loadSetup();
};
$('#muse-logout').onclick = async () => {
  await api('POST', '/api/accounts/muse-cli/logout', {});
  $('#muse-model').close();
  loadSetup();
};

// ---------- account login: Claude Code, Codex (Figma v0.3.0 28–29) ----------
// One entry per official program; Muse Code keeps its own row above (30–31).
const ACCOUNTS = {
  'claude-cli': {
    login: 'Claude로 로그인', company: 'Anthropic', program: 'Claude Code',
    sub: (i) => `Claude Code 공식 로그인 · ${i.plan ? `${i.plan} 구독 · ` : ''}평소 구독 한도에서 나가요`,
    modelName: (id) => ({ haiku: 'Haiku', sonnet: 'Sonnet (추천)', opus: 'Opus' }[id] || id || 'Claude Code 기본'),
  },
  'codex-cli': {
    login: 'ChatGPT로 로그인', company: 'OpenAI', program: 'Codex',
    sub: (i) => `Codex 공식 로그인 · ${i.plan ? `${i.plan} 구독 · ` : ''}Plus·Pro 주간 사용량에서 나가요`,
    modelName: (id) => id || '기본 (Codex 추천)',
  },
};
const ACCOUNT_ORDER = ['claude-cli', 'codex-cli', 'muse-cli'];
const accountRow = (item) => (ACCOUNTS[item.id] ? cliAccountRow(item) : museAccountRow(item));

function cliAccountRow(item) {
  const cfg = ACCOUNTS[item.id];
  const row = el('div', 'ai-item account-row');
  row.dataset.account = item.id;
  const text = el('div', 'text');
  const line = el('div', 'line');
  const ready = item.status === 'ready';
  const flow = item.login || acctFlows[item.id];
  const phone = flow?.from === 'phone' && ['install', 'browser', 'check'].includes(flow?.step);
  const label = phone ? '휴대폰에서 로그인 중' : ready ? '연결됨' : item.expired ? '다시 로그인 필요' : '로그인 안 됨';
  line.append(el('span', 'name', item.accountName || item.name), el('span', `caption ${phone ? 'accent' : ready ? 'ok' : item.expired ? 'warn' : 'muted'}`, label));
  text.appendChild(line);
  text.appendChild(el('div', 'caption muted', phone ? '휴대폰에서 공식 링크를 열었어요. 코드가 오면 Claude Code에 바로 넘겨요.'
    : ready ? cfg.sub(item)
      : item.expired ? '로그인이 끝났어요. 다시 로그인할 때까지 이 AI는 방에서 쉬어요.' : item.method));
  row.appendChild(text);
  if (ready && !phone) {
    if (state.room) {
      const add = el('button', 'ghost', '대화방에 넣기');
      add.title = `"${state.room.title}" 방에 넣어요`;
      add.onclick = async () => {
        if (await addToCurrentRoom(item)) add.textContent = '넣었어요';
      };
      row.appendChild(add);
    }
    const model = el('button', 'secondary model-button', `모델 · ${cfg.modelName(item.model)}`);
    model.onclick = () => openAcctModel(item.id);
    row.appendChild(model);
  } else {
    const b = el('button', phone ? 'secondary' : 'primary', phone ? 'Mac에서 로그인' : item.expired ? '다시 로그인' : cfg.login);
    b.onclick = () => startAcctLogin(item.id);
    row.appendChild(b);
  }
  return row;
}

const acctFlows = {}; // last login state per account, for the row label
let acctTimer = null;
let acctCurrent = '';
function renderAcctLogin(id, s) {
  const cfg = ACCOUNTS[id];
  const failed = s.step === 'error';
  const installing = s.step === 'install' && s.installing;
  $('#acct-login-title').textContent = failed ? '로그인하지 못했어요' : cfg.login;
  $('#acct-login-desc').textContent = failed ? '다시 하면 새 로그인 창이 열려요.'
    : installing ? `이 컴퓨터에 ${cfg.program}가 없어서 먼저 공식 설치 파일로 설치해요. 끝나면 ${cfg.company} 공식 로그인 창이 열려요.`
      : s.takesCode ? `${cfg.program}가 만든 공식 로그인 링크를 브라우저에서 열었어요. 로그인하고 승인을 누르면 여기로 돌아오거나, 코드가 보이면 아래에 붙여 넣어 주세요.`
        : `브라우저에 ${cfg.company} 공식 로그인 창을 열었어요. 거기서 로그인하고 승인을 누르면 여기로 돌아와요.`;
  const at = { install: 0, browser: 1, check: 2, done: 3 }[s.step] ?? (s.url ? 1 : 0);
  const steps = [
    installing ? [`${cfg.program} 설치 중`, '공식 설치 파일을 받고 있어요. 1–2분 걸려요.'] : [`${cfg.program} 확인`, at > 0 ? '이 컴퓨터에 있어요.' : '이 컴퓨터에 있는지 보고, 없으면 앱이 공식 설치 파일로 설치해요.'],
    ['브라우저에서 로그인', failed && at === 1 ? s.error : s.error ? s.error : s.codeSent ? '코드를 넘겼어요. 확인하고 있어요.' : at > 1 ? '승인했어요.' : at === 1 ? (s.takesCode ? '승인 뒤 페이지에 코드가 보이면 복사해서 붙여 넣어 주세요.' : '로그인하고 승인을 눌러 주세요.') : '설치가 끝나면 로그인 창이 열려요.'],
    ['연결 확인', '플랜을 읽어 오면 끝나요.'],
  ];
  if (failed && at === 0) steps[0][1] = s.error;
  const box = $('#acct-login-steps');
  box.innerHTML = '';
  steps.forEach(([name, desc], i) => {
    const li = el('li', i > at ? 'later' : '');
    const bad = (failed && i === at) || (i === 1 && s.error && !failed);
    li.appendChild(el('span', `mark ${bad ? 'warn' : i < at ? 'ok' : i === at ? 'accent' : 'muted'}`, bad ? '!' : i < at ? '✓' : String(i + 1)));
    const t = el('div');
    t.append(el('div', 'strong', name), el('div', 'caption muted', desc));
    li.appendChild(t);
    box.appendChild(li);
  });
  const codeOn = s.step === 'browser' && s.takesCode;
  $('#acct-code-row').hidden = !codeOn;
  $('#acct-code-send').hidden = !codeOn;
  $('#acct-login-open').hidden = !(s.step === 'browser' && s.url);
  if (s.url) $('#acct-login-open').href = s.url;
  $('#acct-login-retry').hidden = !failed;
  $('#acct-login-note').textContent = s.takesCode
    ? '코드는 이 Mac의 Claude Code에 바로 넘기고 이 앱에 남기지 않아요. 로그인 정보는 Claude Code가 직접 보관해요.'
    : `로그인 정보는 ${cfg.program}가 이 컴퓨터에 직접 보관해요. 이 앱은 비밀번호도, 로그인 정보도 보지 않아요.`;
}
async function pollAcctLogin() {
  clearTimeout(acctTimer);
  const dialog = $('#acct-login');
  const id = acctCurrent;
  if (!dialog.open || !id) return;
  const s = await api('GET', `/api/accounts/${id}/login`).catch(() => null);
  if (!dialog.open) return;
  if (s) {
    acctFlows[id] = s;
    renderAcctLogin(id, s);
    if (s.step === 'done') {
      dialog.close('done');
      return loadSetup({ fresh: true });
    }
    if (s.step === 'error' || s.step === 'idle') return;
  }
  acctTimer = setTimeout(pollAcctLogin, 1000);
}
async function startAcctLogin(id) {
  acctCurrent = id;
  $('#acct-code').value = '';
  const s = await api('POST', `/api/accounts/${id}/login`, { from: 'mac' });
  acctFlows[id] = s;
  renderAcctLogin(id, s);
  if (!$('#acct-login').open) {
    $('#acct-login').returnValue = '';
    $('#acct-login').showModal();
  }
  pollAcctLogin();
}
$('#acct-login-retry').onclick = () => startAcctLogin(acctCurrent);
$('#acct-code-send').onclick = async () => {
  const code = $('#acct-code').value.trim();
  if (!code) return $('#acct-code').focus();
  try {
    renderAcctLogin(acctCurrent, await api('POST', `/api/accounts/${acctCurrent}/login/code`, { code }));
    $('#acct-code').value = '';
  } catch (err) {
    alert(err.message);
  }
};
$('#acct-login').addEventListener('close', () => {
  clearTimeout(acctTimer);
  if ($('#acct-login').returnValue !== 'done' && acctCurrent) api('DELETE', `/api/accounts/${acctCurrent}/login`).catch(() => {});
  delete acctFlows[acctCurrent];
});

async function openAcctModel(id) {
  acctCurrent = id;
  const cfg = ACCOUNTS[id];
  const d = await api('GET', `/api/accounts/${id}`);
  $('#acct-model-title').textContent = `${cfg.program === 'Codex' ? 'ChatGPT' : 'Claude'} 모델`;
  $('#acct-model-desc').textContent = `${cfg.program} 공식 로그인${d.plan ? ` · ${d.plan} 구독` : ''}. 여기서 고른 모델이 모든 방의 기본이에요.`;
  const box = $('#acct-models');
  box.innerHTML = '';
  const rows = id === 'codex-cli' ? [{ id: '', name: '기본', desc: '추천 · Codex가 알맞은 모델을 골라요' }, ...d.models.slice(0, 5)] : d.models;
  if (d.model && !rows.some((r) => r.id === d.model)) rows.push({ id: d.model, name: d.model, desc: '지금 쓰는 모델' });
  for (const c of rows) {
    const label = el('label', 'radio');
    const input = el('input');
    Object.assign(input, { type: 'radio', name: 'acct-model', value: c.id, checked: c.id === (d.model || '') });
    const t = el('span');
    t.append(el('span', 'r-title', c.name), el('span', 'caption muted', c.desc || ''));
    label.append(input, t);
    box.appendChild(label);
  }
  if (!rows.length) box.appendChild(el('p', 'caption muted', '모델 목록을 읽지 못했어요. 기본 모델을 써요.'));
  $('#acct-model-note').textContent = `방마다 다른 모델이 필요하면 대화방의 참가자 설정에서 바꿔요. ${id === 'codex-cli' ? '목록은 Codex가 알려 주는 모델로 채워요.' : ''}`;
  $('#acct-model').showModal();
}
$('#acct-model-save').onclick = async () => {
  await api('PUT', `/api/accounts/${acctCurrent}`, { model: $('#acct-models input:checked')?.value || '' });
  $('#acct-model').close();
  loadSetup();
};
$('#acct-logout').onclick = async () => {
  await api('POST', `/api/accounts/${acctCurrent}/logout`, {});
  $('#acct-model').close();
  loadSetup({ fresh: true });
};

async function addToCurrentRoom(item) {
  if (!state.room) return alert('먼저 대화방을 열어 주세요.');
  const existing = state.room.participants;
  const base = item.roomName || NICE_NAMES[item.id] || item.name;
  let name = base;
  for (let i = 2; existing.some((p) => p.name === name); i++) name = `${base} ${i}`;
  const participants = [
    ...existing,
    { name, provider: item.provider || item.id, model: item.defaultModel || '', strengths: item.strengths || '', weaknesses: item.weaknesses || '', role: item.role || 'worker', share: item.share || 'all' },
  ];
  state.room = { ...state.room, ...(await api('PATCH', `/api/rooms/${state.room.id}`, { participants })) };
  renderParticipants();
  loadRooms();
  return name;
}

// One row of the AI list: name, one colored status word, gray cost on the right, then details.
function setupCard(item) {
  const wrap = el('div', 'ai-item' + (aiFilter.open === item.id ? ' open' : ''));
  const head = el('button', 'ai-row');
  head.type = 'button';
  head.setAttribute('aria-expanded', String(aiFilter.open === item.id));
  const text = el('div', 'text');
  const line = el('div', 'line');
  line.appendChild(el('span', 'name', item.name));
  line.appendChild(el('span', `caption ${item.status === 'ready' ? 'ok' : 'warn'}`, STATUS_LABEL[item.status] || item.status));
  if (item.isNew) line.appendChild(el('span', 'caption accent', '새로 추가'));
  text.appendChild(line);
  if (item.method) text.appendChild(el('div', 'caption muted', item.method));
  head.appendChild(text);
  head.appendChild(el('span', 'cost caption muted', COST_LABEL[item.cost] || ''));
  head.appendChild(el('span', 'chev', '›'));
  head.onclick = () => {
    aiFilter.open = aiFilter.open === item.id ? null : item.id;
    renderSetupList();
  };
  wrap.appendChild(head);
  const row = el('div', 'setup-row');
  wrap.appendChild(row);
  const summary = el('div', 'summary', item.summary);
  summary.title = [item.reason && `추천 이유: ${item.reason}`, item.strengths && `잘하는 일: ${item.strengths}`, item.weaknesses && `약점: ${item.weaknesses}`].filter(Boolean).join('\n');
  row.appendChild(summary);
  if (item.detail && item.status !== 'ready') row.appendChild(el('div', 'note', item.detail));

  if (item.status !== 'ready' || item.kind === 'local') {
    for (const st of item.steps) {
      if (st.text) {
        const t = el('div', 'step-text', st.text);
        if (st.link) {
          const a = el('a', '', ' 열기 ↗');
          a.href = st.link;
          a.target = '_blank';
          a.rel = 'noopener';
          t.appendChild(a);
        }
        row.appendChild(t);
      }
      if (st.command) {
        const cmd = el('div', 'command');
        cmd.appendChild(el('code', '', st.command));
        const copy = el('button', 'ghost', '복사');
        copy.onclick = async () => {
          await navigator.clipboard?.writeText(st.command).catch(() => {});
          copy.textContent = '복사했어요';
          setTimeout(() => (copy.textContent = '복사'), 1200);
        };
        cmd.appendChild(copy);
        row.appendChild(cmd);
      }
    }
  }

  const result = el('div', 'result');
  const actions = el('div', 'actions');
  const test = async () => {
    result.className = 'result muted';
    result.textContent = '테스트 중… (CLI는 수십 초 걸릴 수 있어요)';
    const r = await api('POST', `/api/providers/${item.id}/test`, {});
    result.className = 'result' + (r.ok ? ' ok' : ' err');
    result.textContent = r.ok ? `연결됐어요 (${(r.ms / 1000).toFixed(1)}초): ${r.reply}` : `연결하지 못했어요: ${r.error}`;
    return r.ok;
  };
  if (item.status === 'ready' && state.room) {
    const add = el('button', 'secondary', '대화방에 넣기');
    add.title = `"${state.room.title}" 방에 넣어요`;
    add.onclick = async () => {
      const name = await addToCurrentRoom(item);
      if (name) result.textContent = `"${state.room.title}" 방에 ${name}(으)로 넣었어요.`;
    };
    actions.appendChild(add);
  }
  if (item.keyName) {
    const input = el('input');
    input.placeholder = item.status === 'ready' ? '새 키로 바꾸려면 붙여 넣기' : '여기에 키 붙여 넣기';
    input.autocomplete = 'off';
    const save = el('button', 'secondary', '저장하고 테스트');
    save.onclick = async () => {
      if (!input.value.trim()) return input.focus();
      await api('PUT', '/api/settings', { [item.keyName]: input.value.trim() });
      input.value = '';
      state.modelCache = {};
      const ok = await test();
      if (ok) setTimeout(loadSetup, 1500);
    };
    actions.append(input, save);
  }
  if ((item.status === 'ready' || item.status === 'needs-login') && item.kind !== 'manual') {
    const t = el('button', 'ghost', '연결 테스트');
    t.onclick = test;
    actions.appendChild(t);
  }
  if (item.status === 'not-installed' && (item.kind === 'cli' || item.kind === 'local')) {
    const again = el('button', 'secondary', '설치했어요, 다시 확인');
    again.onclick = () => loadSetup();
    actions.appendChild(again);
  }
  if (actions.children.length) row.appendChild(actions);
  row.appendChild(result);
  return wrap;
}

function renderSetupList() {
  const items = state.setup || [];
  const counts = tabCounts(items);
  const tabs = $('#method-tabs');
  tabs.innerHTML = '';
  for (const t of METHOD_TABS) {
    const b = el('button', aiFilter.tab === t.id && !aiFilter.query ? 'active' : '', `${t.label} ${counts[t.id]}`);
    b.type = 'button';
    b.onclick = () => {
      aiFilter.tab = t.id;
      aiFilter.query = '';
      $('#ai-search').value = '';
      renderSetupList();
    };
    tabs.appendChild(b);
  }
  const box = $('#setup-cards');
  box.innerHTML = '';
  const list = filterItems(items, aiFilter);
  if (aiFilter.query.trim()) {
    if (!list.length) {
      box.appendChild(el('div', 'name', `"${aiFilter.query.trim()}"에 맞는 AI가 없어요`));
      box.appendChild(el('p', 'muted', 'OpenAI와 같은 방식의 주소와 키가 있으면 고급 설정에서 직접 넣을 수 있어요.'));
      const go = el('button', 'secondary', '고급 설정에서 직접 넣기');
      Object.assign(go.style, { alignSelf: 'flex-start', justifySelf: 'start', width: 'auto' });
      go.onclick = () => showSettingsSection('advanced');
      box.appendChild(go);
      return;
    }
    box.appendChild(el('div', 'caption muted group', `"${aiFilter.query.trim()}"로 찾은 AI ${list.length}개 · 모든 연결 방식에서 찾았어요`));
    for (const item of list) box.appendChild(item.account ? accountRow(item) : setupCard(item));
    return;
  }
  const { accounts, others } = splitAccounts(list);
  if (accounts.length) {
    box.appendChild(el('div', 'label muted group', '계정으로 연결 · 키 없이 내 구독으로'));
    accounts.sort((a, b) => ACCOUNT_ORDER.indexOf(a.id) - ACCOUNT_ORDER.indexOf(b.id));
    for (const item of accounts) box.appendChild(accountRow(item));
    box.appendChild(el('p', 'caption muted account-note', '로그인은 각 회사의 공식 창에서 해요. 비밀번호와 로그인 정보는 이 앱이 보지 않고, Claude Code·Codex·Muse Code가 이 컴퓨터에 직접 보관해요. 없으면 앱이 공식 설치 파일로 설치해요.'));
  }
  for (const g of groupItems(others)) {
    box.appendChild(el('div', 'label muted group', g.title));
    for (const item of g.items) box.appendChild(setupCard(item));
  }
}

async function loadSetup({ fresh = false } = {}) {
  const box = $('#setup-cards');
  if (!state.setup) {
    box.innerHTML = '';
    box.appendChild(el('div', 'caption muted', '이 컴퓨터를 확인하는 중…'));
  }
  const items = await api('GET', `/api/setup?need=all${fresh ? '&fresh=1' : ''}`);
  state.setup = items;
  renderSetupList();
  hints.refresh();
  state.providers = await api('GET', '/api/providers');
  const ready = items.filter((i) => i.status === 'ready').length;
  const install = items.filter((i) => i.status !== 'ready' && i.kind !== 'manual').length;
  $('#nav-ai-meta').textContent = [`${ready}개 사용 가능`, install ? `${install}개 더 연결할 수 있어요` : ''].filter(Boolean).join(' · ');
  renderStart();
}

$('#ai-search').addEventListener('input', (e) => {
  aiFilter.query = e.target.value;
  renderSetupList();
});

$('#open-setup').onclick = () => {
  state.settingsSection = 'ai';
  switchTab('settings');
};

// ---------- room settings: mode / lead / checks / auto participants ----------
const roomMode = () => $('#room-mode input:checked')?.value || 'lead';
function renderRoomControls() {
  const r = state.room;
  if (!r) return;
  const mode = ['lead', 'compare', 'all'].includes(r.mode) ? r.mode : 'lead';
  $$('#room-mode input').forEach((i) => (i.checked = i.value === mode));
  $('#room-auto').checked = r.autoParticipants !== false;
  $('#room-numcheck').checked = r.numberCheck !== false;
  $('#room-coverage').checked = r.coverageCheck !== false;
  $('#room-handoff').checked = r.handoff !== false;
  $('#room-when').value = r.respondWhen === 'mention' ? 'mention' : 'always';
  $('#room-followup').value = r.followUpRounds || 0;
  const sel = $('#room-lead');
  sel.innerHTML = '';
  const auto = el('option', '', '자동 (잘하는 AI로 추천)');
  auto.value = '';
  sel.appendChild(auto);
  for (const p of r.participants.filter((x) => x.enabled && x.role !== 'reviewer')) {
    const o = el('option', '', p.name);
    o.value = p.id;
    sel.appendChild(o);
  }
  sel.value = r.participants.some((p) => p.id === r.leadId) ? r.leadId : '';
  sel.disabled = mode !== 'lead';
  renderWorkSelect();
  renderRules();
  renderTeam();
  renderRoomSkills();
  renderSummary();
}
const saveRoomControls = async () => {
  if (!state.room) return;
  const body = {
    mode: roomMode(),
    leadId: $('#room-lead').value || null,
    autoParticipants: $('#room-auto').checked,
    numberCheck: $('#room-numcheck').checked,
    coverageCheck: $('#room-coverage').checked,
    handoff: $('#room-handoff').checked,
    respondWhen: $('#room-when').value,
    followUpRounds: Number($('#room-followup').value) || 0,
  };
  state.room = { ...state.room, ...(await api('PATCH', `/api/rooms/${state.room.id}`, body)) };
  if (body.autoParticipants) state.room = { ...state.room, ...(await api('GET', `/api/rooms/${state.room.id}`)) };
  renderParticipants();
  renderRoomControls();
  loadRooms();
};
['#room-lead', '#room-auto', '#room-when', '#room-followup', '#room-numcheck', '#room-coverage', '#room-handoff'].forEach((id) => $(id).addEventListener('change', saveRoomControls));
$$('#room-mode input').forEach((i) => i.addEventListener('change', saveRoomControls));

// Other rooms keep running in the background: refresh their status in the list.
setInterval(() => {
  if (document.visibilityState === 'visible' && currentTab() === 'rooms') loadRooms().catch(() => {});
}, 5000);


// =====================================================================
// Orca보다 편하게 (Figma v0.2.0 screens 10–13): live session status,
// open in the original tool, "my turn" notifications, the lead's task
// board and 실제 작업 모드 (file edits only with the person's approval).
// =====================================================================
const STATUS_TEXT = { working: '작업 중', waiting: '내 답 기다림', done: '끝남', saved: '저장된 기록' };
const OPENABLE = { 'claude-code': 'Claude Code', codex: 'Codex', 'gemini-cli': 'Gemini CLI' };
function shortProject(p) {
  const parts = String(p).split('/').filter(Boolean);
  return parts.length > 2 ? parts.slice(-2).join('/') : String(p).replace(/^\/Users\/[^/]+/, '~');
}

// ---------- 10 세션 모음: status filter ----------
function renderStatusCounts(list) {
  const n = (st) => list.filter((s) => s.status === st).length;
  const label = { '': '전체', waiting: '내 차례', working: '작업 중', done: '끝남' };
  $$('#status-filter button').forEach((b) => {
    const st = b.dataset.status;
    const c = st && st !== 'done' ? n(st) : 0;
    b.textContent = c ? `${label[st]} ${c}` : label[st];
  });
}
$$('#status-filter button').forEach((b) =>
  b.addEventListener('click', () => {
    $$('#status-filter button').forEach((x) => x.classList.toggle('active', x === b));
    loadSessions();
  }),
);

// ---------- 10-1 원래 도구에서 열기 ----------
$('#session-open').onclick = async () => {
  if (!state.sessionId) return;
  const btn = $('#session-open');
  btn.disabled = true;
  try {
    const r = await api('POST', `/api/sessions/${state.sessionId}/open`);
    if (r.opened) return;
    if (r.command) await navigator.clipboard?.writeText(r.command).catch(() => {});
    const hint = $('#session-open-hint');
    $('.coach-title', hint).textContent = `${r.tool || '원래 도구'}를 열지 못했어요`;
    $('.coach-text', hint).textContent = r.command ? `터미널에 붙여 넣으면 이어져요.\n명령은 복사해 뒀어요.\n${r.command}` : r.reason || '';
    hint.hidden = false;
    setTimeout(() => (hint.hidden = true), 12000);
  } catch (err) {
    alert(err.message);
  } finally {
    btn.disabled = false;
  }
};

// ---------- 12 대화방 · 작업 보드 ----------
const BOARD_COLS = [
  ['todo', '할 일'],
  ['doing', '하는 중'],
  ['waiting', '내 답 기다림'],
  ['done', '끝남'],
];
function renderRoomTabs() {
  const n = (state.room?.tasks || []).length;
  $('#room-tabs [data-view="board"]').textContent = n ? `작업 보드 ${n}` : '작업 보드';
  const ais = (state.room?.participants || []).length;
  $('#room-tabs [data-view="ai"]').textContent = ais ? `AI 상태 ${ais}` : 'AI 상태';
}
function setRoomView(view) {
  state.roomView = view;
  $$('#room-tabs button').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  $('#board').hidden = view !== 'board';
  $('#ai-status').hidden = view !== 'ai';
  $('#messages').hidden = view !== 'chat';
  $('.chat-foot').hidden = view !== 'chat';
  renderRoomTabs();
  if (view === 'board') renderBoard();
  if (view === 'ai') renderAiStatus();
}
$$('#room-tabs button').forEach((b) => (b.onclick = () => setRoomView(b.dataset.view)));

function taskMeta(t) {
  if (t.state === 'doing') return `하는 중 · ${relTime(t.startedAt || t.updatedAt)}`;
  if (t.state === 'waiting') return `내 답 기다림 · ${relTime(t.updatedAt)}`;
  if (t.state === 'done') return t.failed ? '실패했어요' : `끝남 · ${new Date(t.updatedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
  return '대기';
}
function renderBoard() {
  const box = $('#board');
  box.innerHTML = '';
  const tasks = state.room?.tasks || [];
  if (!tasks.length) {
    const e = el('div', 'board-empty');
    e.append(
      el('div', 'title-md', '아직 나눠 맡긴 일이 없어요'),
      el('p', 'muted', '진행 담당 모드 방에서 일을 시키면 진행 담당이 나눈 일이 여기에\n할 일 → 하는 중 → 끝남 순서로 쌓여요.'),
    );
    const back = el('button', 'primary', '대화로 돌아가기');
    back.onclick = () => setRoomView('chat');
    e.appendChild(back);
    box.appendChild(e);
    return;
  }
  const lead = state.room.participants.find((p) => p.id === state.room.leadId) || state.room.participants.find((p) => p.enabled);
  box.appendChild(el('p', 'caption muted', `${lead ? `진행 담당 ${subj(lead.name)}` : '진행 담당이'} 나눠 맡긴 일이에요. 일을 누르면 그 일을 하던 대화로 가요.`));
  const cols = el('div', 'board-cols');
  for (const [st, label] of BOARD_COLS) {
    const list = tasks.filter((t) => t.state === st).reverse();
    const col = el('div', 'board-col');
    col.appendChild(el('div', `label ${st === 'waiting' && list.length ? 'warn' : 'muted'}`, `${label} ${list.length}`));
    for (const t of list) {
      const row = el('button', `task-row ${st}`);
      row.type = 'button';
      const meta = el('div', 'caption');
      meta.append(el('span', '', t.owner), el('span', `task-state ${t.failed ? 'failed' : st}`, taskMeta(t)));
      row.append(el('div', 'task-title', t.title), meta);
      row.onclick = () => jumpToMessage(t.msgId);
      col.appendChild(row);
      if (st === 'waiting') {
        const go = el('button', 'secondary', '답하러 가기');
        go.onclick = () => jumpToMessage(t.msgId);
        col.appendChild(go);
      }
    }
    cols.appendChild(col);
  }
  box.appendChild(cols);
}
function jumpToMessage(id) {
  setRoomView('chat');
  if (!id) return;
  const target = $(`#messages [data-mid="${id}"]`);
  if (target) {
    target.scrollIntoView({ block: 'center' });
    target.classList.add('flash');
    setTimeout(() => target.classList.remove('flash'), 1600);
  }
}

// ---------- 13-2 · 13-3 파일 수정 허락 ----------
function editBlockEl(m) {
  const b = el('div', 'edit-block');
  if (m.editError) {
    b.append(el('div', 'caption danger', `파일 수정 제안을 받지 못했어요: ${m.editError}`));
    return b;
  }
  b.dataset.edit = m.editId;
  b.appendChild(el('div', 'caption muted', '불러오는 중…'));
  api('GET', `/api/approvals/${m.editId}`).then((d) => fillEditBlock(b, d), () => (b.innerHTML = '<div class="caption muted">허락 요청을 찾지 못했어요</div>'));
  return b;
}
function fillEditBlock(b, d) {
  b.innerHTML = '';
  const n = d.files.length;
  b.appendChild(el('div', 'strong', `${subj(d.agent.name)} 파일 ${n}개를 ${d.state === 'pending' ? '고치려 해요' : '고치자고 했어요'}`));
  b.appendChild(el('div', 'caption muted', `허락한 폴더 ${shortProject(d.folder)} 안에서만 고쳐요`));
  const files = el('div', 'edit-files');
  for (const f of d.files) {
    const r = el('div', 'edit-file');
    r.append(el('code', '', f.path), el('code', 'muted', f.created ? `새 파일 +${f.added}` : `+${f.added} −${f.removed}`));
    files.appendChild(r);
  }
  b.appendChild(files);
  const act = el('div', 'row');
  const call = async (decision) => {
    act.querySelectorAll('button').forEach((x) => (x.disabled = true));
    try {
      fillEditBlock(b, await api('POST', `/api/approvals/${d.id}`, { decision }));
    } catch (err) {
      alert(err.message);
      api('GET', `/api/approvals/${d.id}`).then((x) => fillEditBlock(b, x)).catch(() => {});
    }
  };
  const time = (t) => (t ? new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '');
  if (d.state === 'pending') {
    const ok = el('button', 'primary', '허락하고 고치기');
    ok.onclick = () => call('approve');
    const view = el('button', 'secondary', '바뀔 내용 보기');
    view.onclick = () => showDiff(d.id, b);
    const no = el('button', 'ghost', '거절');
    no.onclick = () => call('reject');
    act.append(ok, view, no);
  } else if (d.state === 'applied') {
    act.append(iconEl('check'), el('span', 'caption ok', `고쳤어요 · ${time(d.appliedAt)} · 파일 ${n}개${d.by ? ` · ${d.by.name}에서 허락` : ''}`));
    const undo = el('button', 'ghost', '되돌리기');
    undo.onclick = () => call('revert');
    act.appendChild(undo);
  } else if (d.state === 'rejected') act.appendChild(el('span', 'caption muted', `${d.by ? `${d.by.name}에서 ` : ''}거절했어요. 파일은 그대로예요.`));
  else if (d.state === 'reverted') act.appendChild(el('span', 'caption muted', `되돌렸어요 · ${time(d.revertedAt)}`));
  else if (d.state === 'conflict') act.appendChild(el('span', 'caption warn', `요청 뒤에 바뀐 파일이 있어서 적용하지 않았어요: ${(d.conflict || []).join(', ')}`));
  b.appendChild(act);
}
async function showDiff(id, b) {
  const old = $('.edit-diff', b);
  if (old) return old.remove();
  const d = await api('GET', `/api/approvals/${id}?view=diff`);
  const box = el('div', 'edit-diff');
  for (const f of d.files) {
    box.appendChild(el('div', 'label', f.path));
    const pre = el('pre', 'diff');
    for (const l of f.lines) pre.appendChild(el('div', { '+': 'add', '-': 'del' }[l.k] || 'muted', { '+': '+ ', '-': '− ', ' ': '  ', '…': '⋯' }[l.k] + l.s));
    if (f.more) pre.appendChild(el('div', 'muted', `${f.more}줄이 더 있어요`));
    box.appendChild(pre);
  }
  b.insertBefore(box, b.lastElementChild);
}

// Room settings: which allowed folder this room may change.
let workCache = null;
async function workInfo(force) {
  if (!workCache || force) workCache = await api('GET', '/api/work').catch(() => ({ enabled: false, folders: [] }));
  return workCache;
}
async function renderWorkSelect() {
  const r = state.room;
  if (!r) return;
  const w = await workInfo();
  const sel = $('#room-work');
  sel.innerHTML = '';
  const none = el('option', '', '없음 · AI는 대화만 해요');
  none.value = '';
  sel.appendChild(none);
  for (const f of w.folders.filter((x) => x.write)) {
    const o = el('option', '', shortProject(f.path));
    o.value = f.path;
    o.title = f.path;
    sel.appendChild(o);
  }
  sel.value = r.workFolder && w.folders.some((f) => f.path === r.workFolder) ? r.workFolder : '';
  sel.disabled = !w.enabled;
  $('#room-work-note').textContent = !w.enabled
    ? '설정 > 실제 작업 모드에서 켜고 폴더를 허락하면 고를 수 있어요.'
    : '고르면 AI가 이 폴더의 파일 수정을 제안하고, 내가 허락해야 바뀌어요.';
}
$('#room-work').addEventListener('change', async () => {
  try {
    state.room = { ...state.room, ...(await api('PATCH', `/api/rooms/${state.room.id}`, { workFolder: $('#room-work').value || null })) };
  } catch (err) {
    alert(err.message);
  }
  renderRoomControls();
});

// ---------- 11-2 설정 · 알림 ----------
let notifyPrefs = null;
async function loadNotify() {
  notifyPrefs = await api('GET', '/api/notify');
  for (const i of $$('#set-notify [data-pref]')) i.checked = !!notifyPrefs[i.dataset.pref];
  $('#quiet-start').value = notifyPrefs.quietStart;
  $('#quiet-end').value = notifyPrefs.quietEnd;
  const phones = (syncInfo?.live?.devices || (await api('GET', '/api/sync').catch(() => null))?.live?.devices || []).filter((d) => d.push).length;
  $('#notify-phone-desc').textContent = `앱을 꺼 두거나 집 밖에 있어도 보내요 · 알림에 대화 내용은 넣지 않아요${phones ? ` · 연결된 기기 ${phones}대` : ''}`;
  updateNotifyNav();
}
function updateNotifyNav() {
  if (!notifyPrefs) return;
  const where = [notifyPrefs.mac && '맥', notifyPrefs.phone && '휴대폰'].filter(Boolean);
  $('#nav-notify-meta').textContent = where.length ? `내 차례일 때 ${where.join('·')}` : '꺼짐';
}
async function saveNotify(patch) {
  try {
    notifyPrefs = await api('PUT', '/api/notify', patch);
    $('#notify-msg').textContent = '';
  } catch (err) {
    $('#notify-msg').textContent = err.message;
  }
  loadNotify();
}
$$('#set-notify [data-pref]').forEach((i) =>
  i.addEventListener('change', () => {
    if (i.dataset.pref === 'mac' && i.checked) askNotificationPermission();
    saveNotify({ [i.dataset.pref]: i.checked });
  }),
);
$('#quiet-start').addEventListener('change', (e) => saveNotify({ quietStart: e.target.value }));
$('#quiet-end').addEventListener('change', (e) => saveNotify({ quietEnd: e.target.value }));
async function testNotify() {
  await askNotificationPermission();
  await api('POST', '/api/notify/test');
  $('#notify-msg').textContent = '알림을 보냈어요. 안 보이면 맥의 시스템 설정 > 알림에서 이 앱을 허용해 주세요.';
}

// ---------- 13 설정 · 실제 작업 모드 ----------
async function loadWork() {
  const w = await workInfo(true);
  $('#work-enabled').checked = w.enabled;
  $('#work-enabled-label').textContent = w.enabled ? '켜짐' : '꺼짐';
  const ul = $('#work-folders');
  ul.innerHTML = '';
  for (const f of w.folders) {
    const li = el('li', 'folder-row');
    const text = el('div', 'folder-text');
    text.append(el('code', '', f.path), el('div', 'caption muted', `${f.write ? '읽기·쓰기' : '읽기만'}${f.addedAt ? ` · ${new Date(f.addedAt).toLocaleDateString()}에 추가` : ''}${f.exists === false ? ' · 폴더가 없어요' : ''}`));
    const rm = el('button', 'ghost', '빼기');
    rm.onclick = async () => {
      await api('DELETE', '/api/work/folders', { path: f.path });
      loadWork();
    };
    li.append(text, rm);
    ul.appendChild(li);
  }
  $('#work-empty').hidden = w.folders.length > 0;
  $('#work-add-btn').textContent = w.enabled ? '폴더 추가' : '켜고 폴더 추가';
  $('#work-pick').hidden = !window.lccDesktop?.pickFolder;
  $('#nav-work-meta').textContent = w.enabled ? `켜짐 · 폴더 ${w.folders.length}곳` : '꺼짐 · AI는 대화만 해요';
}
$('#work-enabled').addEventListener('change', async (e) => {
  await api('PUT', '/api/work', { enabled: e.target.checked });
  if (e.target.checked && !(await workInfo(true)).folders.length) $('#work-path').focus();
  loadWork();
});
$('#work-pick').onclick = async () => {
  const p = await window.lccDesktop.pickFolder();
  if (p) $('#work-path').value = p;
};
$('#work-add').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('POST', '/api/work/folders', { path: $('#work-path').value, write: !$('#work-readonly').checked, enable: true });
    $('#work-path').value = '';
    $('#work-msg').textContent = '';
  } catch (err) {
    $('#work-msg').textContent = err.message;
  }
  loadWork();
});

// ---------- 11 내 차례 알림: app-wide events ----------
async function askNotificationPermission() {
  if (!('Notification' in window) || Notification.permission !== 'default') return;
  try {
    await Notification.requestPermission();
  } catch {
    /* older browsers */
  }
}
function showNotification(n) {
  if (!n.mac || !('Notification' in window) || Notification.permission !== 'granted') return;
  // While the person is looking at the app, the room/list already shows it.
  if (n.kind !== 'test' && document.visibilityState === 'visible' && document.hasFocus()) return;
  const note = new Notification(n.title, { body: n.body || '', tag: n.id });
  note.onclick = () => {
    window.focus();
    if (n.roomId) {
      switchTab('rooms');
      openRoom(n.roomId);
    } else if (n.sessionId) {
      switchTab('sessions');
      openSession(n.sessionId);
    }
  };
}
(function listenAppEvents() {
  const es = new EventSource('/api/events');
  es.addEventListener('notify', (e) => showNotification(JSON.parse(e.data)));
  es.addEventListener('session-status', () => {
    if (sessionsTabActive()) loadSessions({ quiet: true }).catch(() => {});
  });
  let syncSoon;
  es.addEventListener('sync', () => {
    if ($('#view-settings').classList.contains('hidden') || state.settingsSection !== 'sync') return;
    clearTimeout(syncSoon);
    syncSoon = setTimeout(() => loadSync().catch(() => {}), 150);
  });
  es.addEventListener('inbox', () => {
    if (currentTab() === 'rooms') loadRooms().catch(() => {});
  });
})();
api('GET', '/api/notify').then((p) => {
  notifyPrefs = p;
  updateNotifyNav();
  if (p.mac) askNotificationPermission();
}).catch(() => {});
workInfo().then((w) => ($('#nav-work-meta').textContent = w.enabled ? `켜짐 · 폴더 ${w.folders.length}곳` : '꺼짐 · AI는 대화만 해요'));

// ==============================================================// 아트리움에서 가져온 것 (Figma v0.3.0 screens 18–21): AI 상태 탭, 팀 구성
// (닉네임 · 역할 · 진행 방식, 위계 없음), AI끼리 넘기기와 승인 카드,
// 붙여넣기 AI의 새 글 알리는 방법 (웹훅 / 5분마다 확인 / 내가 옮기기).
// =====================================================================
const ROOM_ROLE = { lead: '진행 담당', worker: '작업자', reviewer: '검토자' };
const AUTONOMY = { auto: '혼자 진행', ask: '물어보고 진행' };
const ASK_FOR = [
  ['scope', '기획 밖으로 바꾸거나 일을 늘릴 때'],
  ['money', '돈이 드는 일 (유료 API, 결제)'],
  ['files', '내 컴퓨터 파일을 고칠 때'],
  ['noOwner', '맡을 AI가 없는 일'],
];
const askForOf = (r) => (Array.isArray(r.askFor) ? r.askFor : ASK_FOR.map(([k]) => k));
const llmOf = (p) => p.llm || p.name;
const roleOf = (r, p) => (p.role === 'reviewer' ? 'reviewer' : p.id === r.leadId || p.id === r.coLeadId ? 'lead' : 'worker');
const clock = (t) => (t ? new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '');

// ---------- 18 대화방 · AI 상태 ----------
const AI_STATE = { working: '작업 중', idle: '대기 중', waiting: '답 기다리는 중', quiet: '뜸함', off: '꺼짐' };
let aiStatusTimer = null;
async function renderAiStatus() {
  const box = $('#ai-status');
  if (!state.room || state.roomView !== 'ai') return;
  const roomId = state.room.id;
  let list;
  try {
    list = await api('GET', `/api/rooms/${roomId}/ai-status`);
  } catch (err) {
    box.textContent = err.message;
    return;
  }
  if (state.room?.id !== roomId || state.roomView !== 'ai') return;
  box.innerHTML = '';
  box.appendChild(el('p', 'caption muted', `이 방의 AI ${list.length}명이에요. 이름은 기본으로 LLM 이름이고, 닉네임을 정하면 닉네임으로 보여요. 벨을 끄면 그 AI 글은 알림 없이 쌓여요.`));
  const rows = el('div', 'ai-status-list');
  for (const a of list) {
    const row = el('div', `ai-status-row ${a.status}`);
    row.appendChild(avatarEl(a.name, a.color));
    const text = el('div', 'text');
    const head = el('div', 'line');
    head.append(el('span', 'name', a.name), el('span', 'caption accent', ROOM_ROLE[a.role]), el('span', `caption st-${a.status}`, a.note && a.status !== 'off' ? `${AI_STATE[a.status]} · ${a.note}` : AI_STATE[a.status]));
    text.appendChild(head);
    text.appendChild(el('div', 'caption muted', [a.llm !== a.name && a.llm, a.strengths, AUTONOMY[a.autonomy]].filter(Boolean).join(' · ')));
    text.appendChild(
      el('div', 'caption muted', a.status === 'off' ? a.note : [`마지막 접속 ${a.lastSeenAt ? relTime(a.lastSeenAt) : '없음'}`, `마지막 글 ${a.lastPostAt ? clock(a.lastPostAt) : '없음'}`, `보낸 글 ${a.posts}개`].join(' · ')),
    );
    row.appendChild(text);
    row.appendChild(el('span', 'caption muted connect', a.connect.label));
    const bell = el('button', 'icon-btn');
    bell.type = 'button';
    bell.title = a.muted ? `${a.name} 알림 켜기` : `${a.name} 알림 끄기`;
    bell.setAttribute('aria-label', bell.title);
    bell.appendChild(iconEl(a.muted ? 'bell-off' : 'bell'));
    bell.onclick = () => setParticipant(a.id, { muted: !a.muted }).then(renderAiStatus);
    row.appendChild(bell);
    rows.appendChild(row);
  }
  box.appendChild(rows);
  const quiet = list.find((a) => a.status === 'quiet');
  if (quiet) {
    const help = el('div', 'row ai-quiet');
    help.appendChild(el('span', 'caption muted', `${subj(quiet.name)} ${quiet.note}. ${quiet.connect.kind === 'poll' ? '5분마다 다시 확인하고 있어요.' : ''}`));
    const b = el('button', 'secondary', '지금 다시 부르기');
    b.onclick = async () => {
      b.disabled = true;
      try {
        await api('POST', `/api/rooms/${roomId}/nudge`, { agentId: quiet.id });
      } catch (err) {
        alert(err.message);
      }
      b.disabled = false;
      renderAiStatus();
    };
    help.appendChild(b);
    box.appendChild(help);
  }
  clearTimeout(aiStatusTimer);
  aiStatusTimer = setTimeout(renderAiStatus, 15000);
}

// Change one participant and save the whole list (the API takes the full list).
async function setParticipant(id, patch) {
  const participants = state.room.participants.map((p) => (p.id === id ? { ...p, ...patch } : p));
  state.room = { ...state.room, ...(await api('PATCH', `/api/rooms/${state.room.id}`, { participants })) };
  renderParticipants();
}

// ---------- 19 방 설정 · 팀 구성 ----------
function renderTeam() {
  const r = state.room;
  if (!r) return;
  const on = r.participants.filter((p) => p.enabled !== false);
  const by = (role) => on.filter((p) => roleOf(r, p) === role).map((p) => p.name);
  const leads = by('lead');
  const ask = on.filter((p) => p.autonomy === 'ask').map((p) => p.name);
  const lines = [
    leads.length ? `진행 담당 · ${leads.join(', ')}${leads.length > 1 ? ' (번갈아 진행)' : ''}` : '진행 담당 · 자동 (잘하는 AI)',
    by('worker').length ? `작업자 · ${by('worker').join(', ')}` : '',
    by('reviewer').length ? `검토자 · ${by('reviewer').join(', ')}` : '',
    ask.length ? `물어보고 진행 · ${ask.join(', ')}` : '',
  ].filter(Boolean);
  const ul = $('#team-list');
  ul.innerHTML = '';
  for (const l of lines) ul.appendChild(el('li', '', l));
  const n = askForOf(r).length;
  $('#team-meta').textContent = n ? `나에게 묻는 일 ${n}가지 · 편집에서 바꿔요` : '나에게 묻는 일 없음 · 편집에서 바꿔요';
}

function openTeam() {
  const r = state.room;
  const box = $('#team-rows');
  box.innerHTML = '';
  for (const p of r.participants) {
    box.appendChild(avatarEl(p.name, p.color));
    const nick = el('input', 'team-nick');
    nick.dataset.id = p.id;
    nick.placeholder = llmOf(p);
    nick.value = p.name !== llmOf(p) ? p.name : '';
    nick.maxLength = 40;
    nick.setAttribute('aria-label', `${llmOf(p)} 부를 이름`);
    box.appendChild(nick);
    box.appendChild(el('span', 'caption muted team-llm', llmOf(p)));
    const role = el('select', 'team-role');
    for (const [v, l] of Object.entries(ROOM_ROLE)) {
      const o = el('option', '', l);
      o.value = v;
      role.appendChild(o);
    }
    role.value = roleOf(r, p);
    role.setAttribute('aria-label', `${p.name} 역할`);
    box.appendChild(role);
    const mode = el('select', 'team-mode');
    for (const [v, l] of Object.entries(AUTONOMY)) {
      const o = el('option', '', l);
      o.value = v;
      mode.appendChild(o);
    }
    mode.value = p.autonomy === 'ask' ? 'ask' : 'auto';
    mode.setAttribute('aria-label', `${p.name} 진행 방식`);
    box.appendChild(mode);
  }
  $('#team-colead').checked = !!r.coLeadId;
  const ask = $('#team-askfor');
  ask.innerHTML = '';
  for (const [k, l] of ASK_FOR) {
    const t = el('label', 'toggle');
    const i = el('input');
    i.type = 'checkbox';
    i.setAttribute('role', 'switch');
    i.value = k;
    i.checked = askForOf(r).includes(k);
    t.append(i, el('span', 'track'), l);
    ask.appendChild(t);
  }
  $('#team-error').hidden = true;
  $('#team-dialog').showModal();
}
$('#edit-team').onclick = openTeam;
$('#team-save').onclick = async () => {
  const r = state.room;
  const nicks = $$('#team-rows .team-nick');
  const roles = $$('#team-rows .team-role');
  const modes = $$('#team-rows .team-mode');
  const participants = r.participants.map((p, i) => ({
    ...p,
    name: nicks[i].value.trim() || llmOf(p),
    llm: llmOf(p),
    role: roles[i].value === 'reviewer' ? 'reviewer' : 'worker',
    autonomy: modes[i].value,
  }));
  const err = (t) => {
    $('#team-error').textContent = t;
    $('#team-error').hidden = false;
  };
  const names = participants.map((p) => p.name);
  if (new Set(names).size !== names.length) return err('부를 이름이 겹치지 않게 해 주세요.');
  const leads = participants.filter((p, i) => roles[i].value === 'lead');
  const alt = $('#team-colead').checked;
  if (alt && leads.length < 2) return err('번갈아 맡으려면 역할이 "진행 담당"인 AI가 두 명 있어야 해요.');
  if (leads.length > (alt ? 2 : 1)) return err(alt ? '진행 담당은 두 명까지 정할 수 있어요.' : '진행 담당은 한 명만 정해요. 두 명이면 "번갈아 맡기"를 켜 주세요.');
  const body = {
    participants,
    leadId: leads[0]?.id || null,
    coLeadId: alt ? leads[1]?.id || null : null,
    askFor: $$('#team-askfor input').filter((i) => i.checked).map((i) => i.value),
  };
  if (leads.length) body.mode = 'lead';
  try {
    state.room = { ...state.room, ...(await api('PATCH', `/api/rooms/${r.id}`, body)) };
  } catch (e) {
    return err(e.message);
  }
  $('#team-dialog').close();
  renderParticipants();
  renderRoomControls();
  renderMessages();
  loadRooms();
};

// ---------- 20 승인 카드 · 맡을 AI 없음 ----------
function approvalEl(m) {
  const b = el('div', `edit-block action-block ${m.approval.state}`);
  b.appendChild(el('div', `caption ${m.approval.state === 'pending' ? 'warn' : 'muted'}`, `승인이 필요해요 · ${m.author.name}`));
  b.appendChild(el('div', 'body', m.approval.text));
  const act = el('div', 'row');
  if (m.approval.state === 'pending') {
    const call = async (decision) => {
      act.querySelectorAll('button').forEach((x) => (x.disabled = true));
      try {
        await api('POST', `/api/rooms/${state.room.id}/approval`, { messageId: m.id, decision });
      } catch (err) {
        alert(err.message);
        act.querySelectorAll('button').forEach((x) => (x.disabled = false));
      }
    };
    const ok = el('button', 'primary', '승인');
    ok.onclick = () => call('approve');
    const no = el('button', 'secondary', '거절');
    no.onclick = () => call('reject');
    act.append(ok, no);
  } else act.appendChild(el('span', 'caption muted', `${m.approval.state === 'approved' ? '승인했어요' : '거절했어요'} · ${clock(m.approval.decidedAt)}`));
  b.appendChild(act);
  return b;
}
function noOwnerEl(m) {
  const wrap = el('div', 'msg-wrap');
  const b = el('div', 'edit-block action-block no-owner');
  b.appendChild(el('div', 'caption muted', '맡을 AI가 없어요'));
  b.appendChild(el('div', 'body', `${m.content} 이 일을 할 수 있는 AI를 연결하거나, 내가 직접 할 수 있어요.`));
  const act = el('div', 'row');
  const st = m.noOwner?.state || 'pending';
  const call = (choice) => api('POST', `/api/rooms/${state.room.id}/no-owner`, { messageId: m.id, choice }).catch((err) => alert(err.message));
  if (st === 'pending' || st === 'connect') {
    const go = el('button', 'secondary', 'AI 연결하러 가기');
    go.onclick = async () => {
      await call('connect');
      state.settingsSection = 'ai';
      switchTab('settings');
    };
    const mine = el('button', 'ghost', '내가 할게요');
    mine.onclick = () => call('mine');
    act.append(go, mine);
  } else act.appendChild(el('span', 'caption muted', '내가 하기로 했어요'));
  b.appendChild(act);
  wrap.appendChild(b);
  return wrap;
}

// ---------- 21 설정 · 붙여넣기 AI의 새 글 알리는 방법 ----------
const HOOK_LABEL = { webhook: '웹훅 · 바로 깨워요', poll: '5분마다 확인해요', manual: '내가 옮겨요' };
async function loadHooks() {
  let list = [];
  try {
    list = await api('GET', '/api/hooks');
  } catch {
    return;
  }
  const box = $('#hooks-list');
  box.innerHTML = '';
  $('#hooks-block').hidden = !list.length;
  for (const h of list) {
    const row = el('button', 'ai-row');
    row.type = 'button';
    const text = el('div', 'text');
    const line = el('div', 'line');
    line.append(el('span', 'name', h.name), el('span', `caption ${h.switchedAt && h.mode !== 'webhook' ? 'warn' : 'muted'}`, HOOK_LABEL[h.mode]));
    text.appendChild(line);
    text.appendChild(el('span', 'caption muted', h.mode === 'webhook' ? h.url : h.mode === 'poll' ? `GET /api/hooks/pending?ai=${h.key}` : '복사 카드로 붙여 넣어요'));
    row.append(text, el('span', 'chev', '›'));
    row.onclick = () => openHook(h);
    box.appendChild(row);
  }
}
function hookStatusText(h) {
  if (h.switchedAt && h.mode !== 'webhook') return [`웹훅이 3번 연달아 실패해서 ${h.mode === 'poll' ? '5분마다 확인' : '내가 옮기기'}으로 바꿨어요 · ${clock(h.switchedAt)}`, 'warn'];
  if (h.lastTest) return h.lastTest.ok ? [`마지막 테스트 ${clock(h.lastTest.at)} · ${(h.lastTest.ms / 1000).toFixed(1)}초 만에 받았어요`, 'ok'] : [`마지막 테스트 ${clock(h.lastTest.at)} · 실패했어요 (${h.lastTest.error})`, 'warn'];
  if (h.mode === 'poll' && h.lastPollAt) return [`마지막 확인 ${relTime(h.lastPollAt)}`, 'muted'];
  return ['', 'muted'];
}
function fillHook(h) {
  state.hook = h;
  $$('#set-hook input[name="hook-mode"]').forEach((i) => (i.checked = i.value === h.mode));
  $('#hook-url').value = h.url || '';
  $('#hook-url-help').textContent = `${h.name}의 연결 설정에서 복사한 주소를 붙여 넣어요. 주소는 이 기기에만 저장하고 동기화하지 않아요.`;
  $('#hook-fallback').value = h.fallback || 'poll';
  const poll = $('#hook-poll-help');
  poll.hidden = h.mode !== 'poll';
  poll.textContent = `이 AI가 5분마다 GET /api/hooks/pending?ai=${h.key} 로 기다리는 글을 받고, POST /api/hooks/reply 로 답을 보내요.`;
  const [t, cls] = hookStatusText(h);
  $('#hook-status').textContent = t;
  $('#hook-status').className = `caption ${cls}`;
  $('#hook-retry').hidden = !(h.switchedAt && h.mode !== 'webhook' && h.url);
  $('#settings-desc').textContent = `붙여넣기로 참여 · 지금은 ${HOOK_LABEL[h.mode]}`;
}
function openHook(h) {
  for (const k of Object.keys(SECTIONS)) $(`#set-${k}`).classList.add('hidden');
  $('#set-hook').classList.remove('hidden');
  $('#settings-title').textContent = h.name;
  $('#setup-refresh').hidden = false;
  $('#setup-refresh').textContent = '연결 테스트';
  state.settingsSection = 'hook';
  fillHook(h);
}
async function saveHookForm(patch) {
  const h = state.hook;
  const body = patch || {
    mode: $('#set-hook input[name="hook-mode"]:checked')?.value || 'manual',
    url: $('#hook-url').value.trim(),
    fallback: $('#hook-fallback').value,
  };
  try {
    fillHook({ ...h, ...(await api('PUT', `/api/hooks/${encodeURIComponent(h.key)}`, body)) });
  } catch (err) {
    $('#hook-status').textContent = err.message;
    $('#hook-status').className = 'caption err';
  }
}
$('#hook-back').onclick = () => {
  $('#set-hook').classList.add('hidden');
  showSettingsSection('ai');
};
$('#hook-save').onclick = () => saveHookForm();
$('#hook-retry').onclick = () => saveHookForm({ mode: 'webhook' });
$$('#set-hook input[name="hook-mode"]').forEach((i) => i.addEventListener('change', () => ($('#hook-poll-help').hidden = i.value !== 'poll')));
$('#setup-refresh').addEventListener(
  'click',
  async (e) => {
    if (state.settingsSection !== 'hook') return;
    e.stopImmediatePropagation();
    try {
      const t = await api('POST', `/api/hooks/${encodeURIComponent(state.hook.key)}/test`);
      fillHook({ ...state.hook, lastTest: t });
    } catch (err) {
      $('#hook-status').textContent = err.message;
      $('#hook-status').className = 'caption err';
    }
  },
  true,
);

// ---------- 스킬 보관함 (Figma v0.3.0 16, 16-1..16-3, 17) ----------
const SKILL_STATE = { on: ['켜짐', 'ok'], off: ['꺼짐', 'muted'], check: ['확인 필요', 'warn'] };
const SKILL_TABS = [['all', '전체'], ['on', '켜짐'], ['off', '꺼짐'], ['check', '확인 필요']];
const skillDetailOpen = () => !$('#skill-detail').hidden;

async function loadSkills() {
  skillUi.data = await api('GET', '/api/skills');
  const list = skillUi.data.skills;
  const on = list.filter((s) => s.state === 'on').length;
  $('#nav-skills-meta').textContent = list.length ? `${list.length}개 가져옴 · ${on}개 켜짐` : '아직 없음';
  if (state.settingsSection === 'skills') {
    if (skillUi.open && list.some((s) => s.id === skillUi.open)) renderSkillDetail();
    else showSkillList();
  }
  renderRoomSkills();
}

function usedBy(s) {
  const names = skillUi.data.targets.filter((t) => s.targets?.[t.id]).map((t) => t.label.replace(/ \(.*\)$/, ''));
  if (s.state === 'check') return '아직 안 켬';
  return names.length ? names.join(' · ') : '켜 둔 AI 없음';
}

// One row: name, state word, "새로 추가", then "description · source"; who has it on at the right.
function skillRowEl(s, { right, onClick, isNew } = {}) {
  const wrap = el('div', 'ai-item');
  const row = el('button', 'ai-row');
  row.type = 'button';
  const text = el('div', 'text');
  const line = el('div', 'line');
  line.appendChild(el('span', 'name', s.name));
  if (s.state) {
    const [label, cls] = SKILL_STATE[s.state];
    line.appendChild(el('span', `caption ${cls}`, label));
  }
  if (isNew) line.appendChild(el('span', 'caption accent', '새로 추가'));
  text.appendChild(line);
  text.appendChild(el('div', 'caption muted', [s.description, s.hasScripts ? '스크립트 포함' : '', s.source?.ref].filter(Boolean).join(' · ')));
  row.appendChild(text);
  if (right) row.appendChild(right);
  else row.appendChild(el('span', 'cost caption muted', usedBy(s)));
  row.appendChild(el('span', 'chev', '›'));
  if (onClick) row.onclick = onClick;
  wrap.appendChild(row);
  return wrap;
}

function showSkillList() {
  skillUi.open = null;
  $('#skill-detail').hidden = true;
  $('#skills-main').hidden = false;
  $('#settings-title').textContent = SECTIONS.skills.title;
  $('#settings-desc').textContent = SECTIONS.skills.desc;
  $('#setup-refresh').textContent = SECTIONS.skills.action;
  $('#setup-refresh').className = 'primary';
  $('#setup-refresh').hidden = false;
  const all = skillUi.data?.skills || [];
  $('#skills-filter').hidden = !all.length;
  $('#skill-empty').hidden = !!all.length;
  if (!all.length) return renderSkillPacks();
  const counts = Object.fromEntries(SKILL_TABS.map(([k]) => [k, k === 'all' ? all.length : all.filter((s) => s.state === k).length]));
  const tabs = $('#skill-tabs');
  tabs.innerHTML = '';
  for (const [k, label] of SKILL_TABS) {
    if (k !== 'all' && !counts[k]) continue;
    const b = el('button', k === skillUi.tab ? 'active' : '', `${label} ${counts[k]}`);
    b.type = 'button';
    b.onclick = () => {
      skillUi.tab = k;
      showSkillList();
    };
    tabs.appendChild(b);
  }
  const q = skillUi.query.trim().toLowerCase();
  const shown = all.filter((s) => (skillUi.tab === 'all' || s.state === skillUi.tab) && (!q || `${s.name} ${s.description}`.toLowerCase().includes(q)));
  // Grouped by where they came from: "obra/superpowers", "Claude Code", "직접 씀"…
  const groups = new Map();
  for (const s of shown) {
    const key = s.source?.kind === 'github' ? s.source.ref.split('/').slice(0, 2).join('/') : s.source?.kind === 'local' ? `내 컴퓨터 · ${s.source.ref.split(' · ')[0]}` : s.source?.ref || '직접 씀';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }
  const box = $('#skill-list');
  box.innerHTML = '';
  if (!shown.length) box.appendChild(el('p', 'muted', '찾는 스킬이 없어요.'));
  const day = Date.now() - 24 * 3600 * 1000;
  for (const [key, items] of groups) {
    const g = el('div', 'group');
    g.appendChild(el('div', 'label muted', key));
    box.appendChild(g);
    for (const s of items) box.appendChild(skillRowEl(s, { isNew: new Date(s.importedAt).getTime() > day && s.state !== 'on', onClick: () => openSkill(s.id) }));
  }
}
$('#skill-search').addEventListener('input', (e) => {
  skillUi.query = e.target.value;
  showSkillList();
});

// 16-3: starter packs when the library is empty.
function renderSkillPacks() {
  const box = $('#skill-packs');
  box.innerHTML = '';
  for (const pk of skillUi.data?.packs || []) {
    const right = el('span', 'cost caption muted', '넣기');
    box.appendChild(
      skillRowEl({ name: `${pk.title} · ${pk.count}개`, description: pk.desc, source: { ref: pk.from } }, {
        right,
        onClick: async (e) => {
          const btn = e.currentTarget;
          btn.disabled = true;
          right.textContent = '받는 중…';
          $('#skill-pack-msg').textContent = '';
          try {
            const { skills } = await api('POST', '/api/skills/find', { from: 'pack', pack: pk.id });
            await api('POST', '/api/skills', { items: skills });
            await loadSkills();
          } catch (err) {
            $('#skill-pack-msg').textContent = err.message;
            right.textContent = '넣기';
            btn.disabled = false;
          }
        },
      }),
    );
  }
}

// 16-2: who gets it, how it's delivered, the SKILL.md itself.
function openSkill(id) {
  skillUi.open = id;
  skillUi.editing = false;
  renderSkillDetail();
}
function renderSkillDetail() {
  const s = skillUi.data.skills.find((x) => x.id === skillUi.open);
  if (!s) return showSkillList();
  $('#skills-main').hidden = true;
  $('#skill-detail').hidden = false;
  $('#settings-title').textContent = s.name;
  const when = new Date(s.importedAt);
  $('#settings-desc').textContent = [s.description, s.source?.ref && `${s.source.ref}에서 ${when.getMonth() + 1}월 ${when.getDate()}일에 가져옴`].filter(Boolean).join(' · ');
  $('#setup-refresh').hidden = s.source?.kind !== 'github';
  $('#setup-refresh').className = 'ghost';
  $('#setup-refresh').textContent = '새 버전 확인';
  $('#skill-check').hidden = s.state !== 'check';
  const box = $('#skill-targets');
  box.innerHTML = '';
  for (const t of skillUi.data.targets) {
    const lab = el('label', 'toggle');
    const input = el('input');
    input.type = 'checkbox';
    input.setAttribute('role', 'switch');
    input.checked = !!s.targets?.[t.id];
    input.disabled = s.state === 'check';
    input.onchange = async () => {
      try {
        await api('PATCH', `/api/skills/${s.id}`, { targets: { [t.id]: input.checked } });
        await loadSkills();
      } catch (err) {
        input.checked = !input.checked;
        $('#skill-msg').textContent = err.message;
      }
    };
    const inst = s.installed?.[t.id];
    const extra = inst === 'theirs' ? ' (같은 이름의 내 스킬이 이미 있어서 그대로 둬요)' : String(inst || '').startsWith('error') ? ` (설치 못 함: ${inst.slice(7)})` : '';
    lab.append(input, el('span', 'track'), el('span', '', `${t.label} · ${t.how}${extra}`));
    box.appendChild(lab);
  }
  $('#skill-desc').value = s.description;
  $('#skill-body').value = s.body;
  $('#skill-desc').readOnly = $('#skill-body').readOnly = !skillUi.editing;
  $('#skill-save').hidden = !skillUi.editing;
  $('#skill-edit').textContent = skillUi.editing ? '그만 고치기' : '지침 고치기';
}
$('#skill-back').onclick = () => {
  $('#skill-msg').textContent = '';
  showSkillList();
};
$('#skill-reviewed').onclick = async () => {
  await api('PATCH', `/api/skills/${skillUi.open}`, { reviewed: true });
  await loadSkills();
};
$('#skill-edit').onclick = () => {
  skillUi.editing = !skillUi.editing;
  renderSkillDetail();
};
$('#skill-save').onclick = async () => {
  try {
    await api('PATCH', `/api/skills/${skillUi.open}`, { description: $('#skill-desc').value, body: $('#skill-body').value });
    skillUi.editing = false;
    $('#skill-msg').textContent = '저장했어요. 설치한 CLI 스킬 폴더도 같이 바꿨어요.';
    await loadSkills();
  } catch (err) {
    $('#skill-msg').textContent = err.message;
  }
};
$('#skill-delete').onclick = async () => {
  const s = skillUi.data.skills.find((x) => x.id === skillUi.open);
  if (!s || !confirm(`"${s.name}" 스킬을 지울까요? 앱이 설치한 CLI 스킬 폴더도 같이 지워요.`)) return;
  await api('DELETE', `/api/skills/${s.id}`);
  skillUi.open = null;
  await loadSkills();
};
// Same place again: the newer SKILL.md replaces the old one (who has it on stays).
async function checkSkillUpdate() {
  const s = skillUi.data.skills.find((x) => x.id === skillUi.open);
  if (!s) return;
  $('#skill-msg').textContent = '확인하는 중…';
  try {
    const { skills } = await api('POST', '/api/skills/find', { from: 'github', url: `https://github.com/${s.source.ref}` });
    const fresh = skills.find((x) => x.source.ref === s.source.ref) || skills[0];
    if (!fresh) throw new Error('그 주소에서 스킬을 찾지 못했어요');
    if (fresh.body === s.body && fresh.description === s.description) {
      $('#skill-msg').textContent = '새 버전이 없어요.';
      return;
    }
    await api('POST', '/api/skills', { items: [{ ...fresh, name: s.name }] });
    $('#skill-msg').textContent = fresh.hasScripts ? '새 버전으로 바꿨어요. 스크립트가 있어서 다시 확인해 주세요.' : '새 버전으로 바꿨어요.';
    await loadSkills();
  } catch (err) {
    $('#skill-msg').textContent = err.message;
  }
}

// 16-1: import from this computer, GitHub, or write one.
function skillSource() {
  return $('input[name="skill-source"]:checked').value;
}
function openSkillImport() {
  skillUi.found = [];
  skillUi.picked = new Set();
  $('#skill-import-msg').textContent = '';
  renderFound();
  syncSkillSource();
  $('#skill-import').showModal();
}
function syncSkillSource() {
  const src = skillSource();
  $('#skill-gh').hidden = src !== 'github';
  $('#skill-manual').hidden = src !== 'manual';
  if (src === 'local') findSkills();
  else if (src === 'manual') {
    skillUi.found = [];
    renderFound();
  }
  updateImportButton();
}
$$('input[name="skill-source"]').forEach((r) => (r.onchange = syncSkillSource));
async function findSkills() {
  const src = skillSource();
  $('#skill-import-msg').textContent = '찾는 중…';
  try {
    const r = await api('POST', '/api/skills/find', src === 'local' ? { from: 'local' } : { from: 'github', url: $('#skill-url').value });
    skillUi.found = r.skills;
    skillUi.total = r.total;
    // Pick everything when there are only a few; otherwise let the person choose.
    skillUi.picked = new Set(r.skills.length <= 3 ? r.skills.map((_, i) => i) : []);
    if (src === 'local') $('#skill-local-note').textContent = `Claude Code·Codex·Gemini CLI 스킬 폴더에서 ${r.total}개를 찾았어요`;
    $('#skill-import-msg').textContent = r.skills.length ? '' : '스킬을 찾지 못했어요. SKILL.md가 든 폴더가 있는지 확인해 주세요.';
  } catch (err) {
    skillUi.found = [];
    $('#skill-import-msg').textContent = err.message;
  }
  renderFound();
}
$('#skill-find').onclick = findSkills;
$('#skill-url').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    findSkills();
  }
});
function renderFound() {
  const box = $('#skill-found');
  box.innerHTML = '';
  $('#skill-found-wrap').hidden = !skillUi.found.length;
  const more = skillUi.total > skillUi.found.length ? ` (처음 ${skillUi.found.length}개만 보여요)` : '';
  $('#skill-found-label').textContent = `찾은 스킬 ${skillUi.total ?? skillUi.found.length}개 · ${skillUi.picked.size}개 고름${more}`;
  skillUi.found.forEach((s, i) => {
    const pick = el('span', 'cost caption ' + (skillUi.picked.has(i) ? 'accent' : 'muted'), skillUi.picked.has(i) ? '고름' : '고르기');
    const row = skillRowEl({ ...s, state: null }, {
      right: pick,
      isNew: true,
      onClick: () => {
        if (skillUi.picked.has(i)) skillUi.picked.delete(i);
        else skillUi.picked.add(i);
        renderFound();
      },
    });
    row.firstChild.setAttribute('aria-pressed', String(skillUi.picked.has(i)));
    box.appendChild(row);
  });
  updateImportButton();
}
function updateImportButton() {
  const manual = skillSource() === 'manual';
  const n = manual ? 1 : skillUi.picked.size;
  $('#skill-import-go').disabled = !manual && !n;
  $('#skill-import-go').textContent = manual ? '만들기' : `${n}개 가져오기`;
}
$('#skill-import-go').onclick = async () => {
  const manual = skillSource() === 'manual';
  const items = manual
    ? [{ name: $('#skill-new-name').value, description: $('#skill-new-desc').value, body: $('#skill-new-body').value, source: { kind: 'manual', ref: '직접 씀' } }]
    : [...skillUi.picked].map((i) => skillUi.found[i]);
  try {
    const { added } = await api('POST', '/api/skills', { items });
    $('#skill-import').close();
    for (const id of ['#skill-new-name', '#skill-new-desc', '#skill-new-body']) $(id).value = '';
    await loadSkills();
    if (added.length === 1) openSkill(added[0].id);
  } catch (err) {
    $('#skill-import-msg').textContent = err.message;
  }
};

// 17: the room panel's "이 방에서 쓸 스킬" — the library's choice for the AIs in this
// room, unless the room overrides it.
function skillOnInRoom(s, room) {
  const o = room.skills?.[s.id];
  if (typeof o === 'boolean') return o;
  return s.state === 'on';
}
function whoInRoom(s, room) {
  const t = skillUi.data.targets;
  const names = room.participants.filter((p) => p.enabled && (typeof room.skills?.[s.id] === 'boolean' ? true : s.targets?.[targetOfParticipant(p)])).map((p) => p.name);
  return names.length ? names.join(', ') : t.filter((x) => s.targets?.[x.id]).map((x) => x.label.replace(/ \(.*\)$/, '')).join(', ');
}
// Same mapping as targetOf in src/skills.js.
function targetOfParticipant(p) {
  if (p.provider === 'manual') {
    const n = p.name || '';
    if (/pickle|피클/i.test(n)) return 'pickle';
    if (/muse|뮤즈/i.test(n)) return 'muse';
    if (/duet|듀엣/i.test(n)) return 'duet';
    return 'manual';
  }
  return ['claude-cli', 'codex-cli', 'gemini-cli'].includes(p.provider) ? p.provider : 'api';
}
function roomSkillCount(r) {
  return (skillUi.data?.skills || []).filter((s) => s.state !== 'check' && skillOnInRoom(s, r)).length;
}
async function renderRoomSkills() {
  const r = state.room;
  if (!r) return;
  if (!skillUi.data) {
    try {
      skillUi.data = await api('GET', '/api/skills');
    } catch {
      return;
    }
  }
  const usable = skillUi.data.skills.filter((s) => s.state !== 'check');
  const on = usable.filter((s) => skillOnInRoom(s, r));
  $('#room-skills-label').textContent = `이 방에서 쓸 스킬 · ${on.length}개`;
  renderSummary();
  const list = $('#room-skills-list');
  list.innerHTML = '';
  for (const s of on) list.appendChild(el('li', '', `${s.name} · ${whoInRoom(s, r)}`));
  $('#room-skills-meta').textContent = !usable.length
    ? '보관함에 스킬이 없어요. 설정 › 스킬에서 가져와요.'
    : r.skills
      ? '이 방에서만 바꿨어요'
      : '보관함 설정을 따라요 · 이 방에서만 바꿀 수 있어요';
}
$('#edit-room-skills').onclick = async () => {
  const r = state.room;
  if (!r) return;
  skillUi.data = await api('GET', '/api/skills');
  const usable = skillUi.data.skills.filter((s) => s.state !== 'check');
  const box = $('#room-skills-rows');
  box.innerHTML = '';
  $('#room-skills-empty').hidden = !!usable.length;
  for (const s of usable) {
    const lab = el('label', 'toggle');
    const input = el('input');
    input.type = 'checkbox';
    input.setAttribute('role', 'switch');
    input.dataset.id = s.id;
    input.checked = skillOnInRoom(s, r);
    lab.append(input, el('span', 'track'), el('span', '', `${s.name} · ${s.description}`));
    box.appendChild(lab);
  }
  $('#room-skills-dialog').showModal();
};
async function saveRoomSkills(skills) {
  const room = await api('PATCH', `/api/rooms/${state.room.id}`, { skills });
  state.room = { ...state.room, ...room };
  if (skills === null) delete state.room.skills;
  $('#room-skills-dialog').close();
  renderRoomSkills();
}
$('#room-skills-save').onclick = () => {
  // Only what differs from the library is stored as this room's own choice.
  const out = {};
  for (const input of $$('#room-skills-rows input')) {
    const s = skillUi.data.skills.find((x) => x.id === input.dataset.id);
    if (input.checked !== (s.state === 'on')) out[s.id] = input.checked;
  }
  saveRoomSkills(Object.keys(out).length ? out : null);
};
$('#room-skills-reset').onclick = () => saveRoomSkills(null);
loadSkills().catch(() => {});

// ---------- 방 주소: AIs join a room by themselves (Figma v0.3.0 22–23) ----------
const keyUi = { list: [], outside: null, made: null, tab: 0, revealed: false, target: null };
const PERM_LABEL = { read: '읽기만', write: '읽고 쓰기' };
const daysLeft = (t) => Math.max(0, Math.ceil((Date.parse(t) - Date.now()) / 86400e3));
function keyMeta(k, { withRoom = false } = {}) {
  const where = k.where === 'outside' ? '바깥' : '내 컴퓨터';
  const parts = withRoom ? [k.roomTitle, where] : [where];
  if (k.state === 'paused') parts.push('멈춤 · 이 키로 들어오면 막혀요');
  else if (k.state === 'expired') parts.push(`${relTime(k.expiresAt)} 기간이 끝났어요`);
  else {
    if (k.where === 'outside' && keyUi.outside && !keyUi.outside.enabled) parts.push('바깥 연결이 꺼져 있어 못 들어와요');
    else if (k.lastSeenAt) parts.push(`${relTime(k.lastSeenAt)} ${k.lastAction === 'posted' ? '글 씀' : '접속'}`);
    else parts.push('아직 안 들어왔어요');
    parts.push(`${daysLeft(k.expiresAt)}일 남음`);
  }
  return parts.join(' · ');
}
function keyRowEl(k, opts = {}) {
  const row = el('div', `key-row ${k.state}`);
  const head = el('div', 'key-head');
  head.append(el('span', 'dot ' + (k.state === 'active' ? 'ok' : k.state === 'paused' ? 'warn' : 'off')), el('span', 'strong grow', k.name), el('span', 'caption muted', PERM_LABEL[k.perm]));
  const acts = el('div', 'key-actions');
  const act = (label, cls, fn) => {
    const b = el('button', 'link ' + cls, label);
    b.type = 'button';
    b.onclick = fn;
    acts.appendChild(b);
  };
  if (k.state === 'expired') {
    act('새 주소 만들기', '', () => openInvite({ name: k.name, where: k.where, perm: k.perm, roomId: k.roomId }));
    act('지우기', 'danger', () => removeKey(k, true));
  } else {
    if (k.where === 'outside' && keyUi.outside && !keyUi.outside.enabled) act('바깥 연결 켜기', '', () => (switchTab('settings'), showSettingsSection('keys')));
    else act(k.state === 'paused' ? '다시 켜기' : '멈추기', '', () => pauseKey(k, k.state !== 'paused'));
    act('끊기', 'danger', () => removeKey(k));
  }
  row.append(head, el('div', 'caption muted', keyMeta(k, opts)), acts);
  return row;
}
async function loadRoomKeys() {
  const r = state.room;
  if (!r) return;
  try {
    const d = await api('GET', `/api/rooms/${r.id}/keys`);
    if (state.room?.id !== r.id) return;
    keyUi.list = d.keys;
    keyUi.outside = d.outside;
  } catch {
    keyUi.list = [];
  }
  renderRoomKeys();
}
function renderRoomKeys() {
  const box = $('#room-keys-list');
  if (!box) return;
  box.innerHTML = '';
  for (const k of keyUi.list) box.appendChild(keyRowEl(k));
  $('#room-keys-empty').hidden = keyUi.list.length > 0;
  $('#invite-ai').className = keyUi.list.length ? 'secondary wide' : 'primary wide';
}
async function pauseKey(k, paused) {
  try {
    await api('PATCH', `/api/roomkeys/${k.id}`, { paused });
  } catch (e) {
    alertBox(e.message);
  }
  refreshKeys();
}
function removeKey(k, quiet) {
  keyUi.target = k;
  if (quiet) return doRemoveKey();
  $('#disconnect-title').textContent = `${k.name} 연결을 끊을까요?`;
  $('#disconnect-desc').textContent = `키가 바로 막혀요. 다시 들이려면 새 주소와 키를 만들어야 해요.\n지금까지 ${subj(k.name)} 쓴 글은 방에 그대로 남아요.`;
  $('#disconnect-dialog').showModal();
}
async function doRemoveKey() {
  const k = keyUi.target;
  if (!k) return;
  try {
    await api('DELETE', `/api/roomkeys/${k.id}`);
  } catch {}
  $('#disconnect-dialog').close();
  refreshKeys();
}
$('#disconnect-ok').onclick = doRemoveKey;
const refreshKeys = () => (state.settingsSection === 'keys' && !$('#view-settings').classList.contains('hidden') ? loadAllKeys() : loadRoomKeys());
const alertBox = (msg) => window.alert(msg);

function openInvite(preset = {}) {
  const f = $('#invite-dialog');
  $('#invite-name').value = preset.name || '';
  $$('input[name="invite-where"]', f).forEach((i) => (i.checked = i.value === (preset.where || 'local')));
  $$('input[name="invite-perm"]', f).forEach((i) => (i.checked = i.value === (preset.perm || 'write')));
  $('#invite-scope').value = 'recent';
  $('#invite-days').value = '7';
  const outsideOn = !!keyUi.outside?.enabled;
  $('#invite-outside-row').classList.toggle('dim', !outsideOn);
  $('input[value="outside"]', f).disabled = !outsideOn;
  $('#invite-outside-note').textContent = outsideOn
    ? 'Claude Duet, Muse처럼 인터넷에 있는 AI예요. 공용 중계 서버를 거쳐 들어와요.'
    : 'Claude Duet, Muse처럼 인터넷에 있는 AI예요. 설정 › 방 주소와 보안에서 "바깥에서 들어오기"를 켜면 돼요.';
  $('#invite-error').hidden = true;
  keyUi.inviteRoom = preset.roomId || state.room?.id;
  f.showModal();
  $('#invite-name').focus();
}
$('#invite-ai').onclick = () => openInvite();
$('#room-keys-settings').onclick = () => {
  switchTab('settings');
  showSettingsSection('keys');
};
$('#invite-create').onclick = async () => {
  const f = $('#invite-dialog');
  const body = {
    name: $('#invite-name').value.trim(),
    where: $('input[name="invite-where"]:checked', f)?.value || 'local',
    perm: $('input[name="invite-perm"]:checked', f)?.value || 'write',
    scope: $('#invite-scope').value,
    days: Number($('#invite-days').value),
  };
  try {
    const made = await api('POST', `/api/rooms/${keyUi.inviteRoom}/keys`, body);
    f.close();
    openKeyDialog(made);
    refreshKeys();
  } catch (e) {
    $('#invite-error').textContent = e.message;
    $('#invite-error').hidden = false;
  }
};

// How to put the address into each tool. Local keys: header form where the tool takes one.
function keyTabs(m) {
  const k = m.key;
  if (k.where === 'outside') {
    return [
      { label: 'Claude Duet · claude.ai', command: m.url, tell: '설정 › 커넥터 › 사용자 지정 커넥터 추가에서 이 주소를 붙여 넣어요. 그다음 "이 방 커넥터로 들어가서 room_context부터 읽어 줘"라고 말하면 돼요.' },
      { label: 'Muse', command: m.url, tell: 'Muse의 커넥터 설정에서 새 MCP 주소로 붙여 넣어요.' },
      { label: '그 밖의 AI', command: m.url, tell: 'MCP 주소(Streamable HTTP)를 받는 AI라면 이 주소 하나면 돼요. 주소 안에 키가 들어 있어요.' },
    ];
  }
  return [
    { label: 'Claude Code', command: `claude mcp add --transport http llmcc-room \\\n  ${m.url} \\\n  --header "Authorization: Bearer ${m.secret}"`, tell: `넣은 뒤 Claude Code에게 "llmcc-room으로 방에 들어가서 room_context부터 읽어 줘"라고 말하면 돼요.` },
    { label: 'Codex', command: `codex mcp add llmcc-room --url ${m.urlWithKey}`, tell: '넣은 뒤 Codex에게 "llmcc-room 도구로 방에 들어가 줘"라고 말하면 돼요. 주소 안에 키가 들어 있어요.' },
    { label: 'Gemini CLI', command: `gemini mcp add --transport http llmcc-room \\\n  ${m.url} \\\n  --header "Authorization: Bearer ${m.secret}"`, tell: '넣은 뒤 Gemini CLI에게 "llmcc-room으로 방에 들어가 줘"라고 말하면 돼요.' },
    { label: '직접 설정', command: `주소: ${m.url}\n헤더: Authorization: Bearer ${m.secret}\n\n헤더를 못 넣는 도구는 키가 든 주소 하나로:\n${m.urlWithKey}`, tell: 'MCP 방식은 Streamable HTTP예요.' },
  ];
}
const mask = (s) => s.slice(0, 7) + '•'.repeat(20) + s.slice(-2);
function renderKeyDialog() {
  const m = keyUi.made;
  const tabs = keyTabs(m);
  const t = tabs[keyUi.tab] || tabs[0];
  const nav = $('#key-tabs');
  nav.innerHTML = '';
  tabs.forEach((x, i) => {
    const b = el('button', i === keyUi.tab ? 'active' : '', x.label);
    b.type = 'button';
    b.onclick = () => {
      keyUi.tab = i;
      renderKeyDialog();
    };
    nav.appendChild(b);
  });
  const pre = $('#key-command');
  pre.textContent = keyUi.revealed ? t.command : t.command.split(m.secret).join(mask(m.secret));
  pre.dataset.full = t.command;
  $('#key-tell').textContent = t.tell;
  $('#key-secret').textContent = keyUi.revealed ? m.secret : mask(m.secret);
  $('#key-show').textContent = keyUi.revealed ? '가리기' : '보기';
  $('#key-url').textContent = m.key.where === 'outside' ? (keyUi.revealed ? m.url : m.url.split(m.secret).join(mask(m.secret))) : m.url;
  $('#key-url').dataset.full = m.url;
}
function openKeyDialog(m) {
  keyUi.made = m;
  keyUi.tab = 0;
  keyUi.revealed = false;
  const outside = m.key.where === 'outside';
  $('#key-title').textContent = `${subj(m.key.name)} 들어올 준비가 됐어요`;
  $('#key-desc').textContent = outside
    ? `아래 주소를 ${m.key.name}에 넣어 주세요. 주소 안에 키가 들어 있어서 이 창을 닫으면 다시 볼 수 없어요.`
    : `아래 주소와 키를 ${m.key.name}에 넣어 주세요. 키는 이 창을 닫으면 다시 볼 수 없어요.`;
  $('#key-url-label').textContent = outside ? '방 주소 · 키 포함, 지금 한 번만 보여요' : '방 주소';
  $('#key-url-help').textContent = outside ? '공용 중계 서버를 거치는 주소예요. 앱이 켜져 있을 때만 들어올 수 있어요.' : '이 컴퓨터 안에서만 열리는 주소예요.';
  $('#key-secret-field').hidden = outside;
  $('#key-command-copy').textContent = outside ? '주소 복사 (키 포함)' : '명령 복사 (키 포함)';
  $('#key-tools-title').textContent = `${m.key.name}${hasBatchim(m.key.name) ? '이' : '가'} 쓸 수 있는 도구`;
  $('#key-tools').textContent = [
    'room_context   방 규칙·진행 지침·팀 구성 읽기',
    `read_messages  글 읽기 (${{ recent: '최근 50개부터', new: '들어온 뒤 글만', all: '방 전체' }[m.key.scope]})`,
    'wait_for_turn  내 차례가 올 때까지 기다리기',
    ...(m.key.perm === 'write' ? ['post_message   글 쓰기 (한 시간에 30개)'] : []),
  ].join('\n');
  renderKeyDialog();
  $('#key-dialog').showModal();
}
$('#key-show').onclick = () => {
  keyUi.revealed = !keyUi.revealed;
  renderKeyDialog();
};
$$('#key-dialog [data-copy]').forEach((b) => {
  b.onclick = async () => {
    const id = b.dataset.copy;
    const m = keyUi.made;
    const text = id === 'key-secret' ? m.secret : $('#' + id).dataset.full || $('#' + id).textContent;
    try {
      await navigator.clipboard.writeText(text);
      const old = b.textContent;
      b.textContent = '복사했어요';
      setTimeout(() => (b.textContent = old), 1500);
    } catch {}
  };
});
// Once the AI actually joins, the dialog says so.
function onKeyEvent(m) {
  if (m.author?.name !== '방 주소') return;
  refreshKeys();
  const k = keyUi.made?.key;
  if (k && $('#key-dialog').open && String(m.content).startsWith(k.name) && /들어왔어요/.test(m.content)) {
    $('#key-status').innerHTML = '';
    $('#key-status').append(el('span', 'dot ok'), document.createTextNode(`${subj(k.name)} 들어왔어요`));
  }
}
$('#key-dialog').addEventListener('close', () => {
  keyUi.made = null;
  $('#key-status').innerHTML = '';
  $('#key-status').append(el('span', 'dot warn'), document.createTextNode('아직 안 들어왔어요 · 들어오면 방에 알려 드려요'));
});

// 설정 › 방 주소와 보안
const LOG_LABEL = { created: '주소 만듦', joined: '들어옴', context: '방 정보 읽음', read: '글 읽음', posted: '글 1개 씀', paused: '멈춤', resumed: '다시 켬', revoked: '끊음', blocked: '막음' };
async function loadAllKeys() {
  let d;
  try {
    d = await api('GET', '/api/roomkeys');
  } catch {
    return;
  }
  keyUi.outside = d.outside;
  renderOutside(d.outside);
  const box = $('#all-keys');
  box.innerHTML = '';
  for (const k of d.keys) box.appendChild(keyRowEl(k, { withRoom: true }));
  $('#all-keys-empty').hidden = d.keys.length > 0;
  $('#setup-refresh').hidden = !d.keys.length;
  const log = $('#key-log');
  log.innerHTML = '';
  for (const e of d.log.slice(0, 30)) {
    const li = el('li', e.action === 'blocked' ? 'warn' : '');
    const when = new Date(e.at);
    li.append(el('span', 'muted', when.toDateString() === new Date().toDateString() ? when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : relTime(e.at)));
    li.append(el('span', '', [e.name || '알 수 없는 키', e.roomTitle !== '(지운 방)' && e.roomId ? e.roomTitle : '', LOG_LABEL[e.action] || e.action, e.why || ''].filter(Boolean).join(' · ')));
    log.appendChild(li);
  }
  if (!d.log.length) log.appendChild(el('li', 'muted', '아직 기록이 없어요.'));
  $('#nav-keys-meta').textContent = `${d.keys.length}개 연결 · 바깥 연결 ${d.outside.enabled ? '켜짐' : '꺼짐'}`;
}
function renderOutside(o) {
  $('#outside-enabled').checked = o.enabled;
  $('#outside-label').textContent = o.enabled ? `켜짐 · ${o.custom ? '내' : '공용'} 중계 서버를 거쳐 들어와요` : '꺼짐 · 내 컴퓨터 안의 AI만 들어와요';
  const st = $('#outside-status');
  st.hidden = !o.enabled;
  st.innerHTML = '';
  const host = o.relay ? new URL(o.relay).host : '';
  if (o.state === 'connected') st.append(el('span', 'dot ok'), document.createTextNode(`${o.custom ? '내' : '공용'} 중계 서버 연결됨 · ${host}`));
  else if (o.state === 'connecting') st.append(el('span', 'dot warn'), document.createTextNode(`중계 서버에 연결하는 중 · ${host}`));
  else st.append(el('span', 'dot off'), document.createTextNode(`${o.error || '중계 서버에 연결하지 못했어요'} · 잠시 뒤 다시 연결해요`));
  st.className = 'caption ' + (o.state === 'connected' ? 'ok-text' : 'muted');
  $('#outside-note').hidden = !o.enabled;
  $('#outside-relay').value = o.custom ? o.relay : '';
  $('#outside-relay-reset').hidden = !o.custom;
}
$('#outside-enabled').onchange = async (e) => {
  if (e.target.checked) {
    e.target.checked = false;
    $('#outside-dialog-relay').textContent = `${keyUi.outside?.relay ? new URL(keyUi.outside.relay).host : ''} · ${keyUi.outside?.custom ? '내가 정한 서버' : '앱에 미리 들어 있어요'}`;
    $('#outside-dialog').showModal();
    return;
  }
  await api('PUT', '/api/roomkeys/outside', { enabled: false });
  loadAllKeys();
};
$('#outside-ok').onclick = async () => {
  $('#outside-dialog').close();
  await api('PUT', '/api/roomkeys/outside', { enabled: true });
  loadAllKeys();
  setTimeout(loadAllKeys, 1500);
};
$('#outside-custom').onclick = () => ($('#outside-relay-form').hidden = !$('#outside-relay-form').hidden);
$('#outside-relay-form').onsubmit = async (e) => {
  e.preventDefault();
  try {
    await api('PUT', '/api/roomkeys/outside', { relay: $('#outside-relay').value.trim() });
  } catch (err) {
    alertBox(err.message);
  }
  loadAllKeys();
};
$('#outside-relay-reset').onclick = async () => {
  await api('PUT', '/api/roomkeys/outside', { relay: '' });
  loadAllKeys();
};
async function revokeAllKeys() {
  if (!window.confirm('모든 방의 방 주소 연결을 끊을까요? 키가 바로 막히고, 다시 들이려면 새 주소를 만들어야 해요.')) return;
  await api('POST', '/api/roomkeys/revoke-all', {});
  loadAllKeys();
}


// ---------- 긴 방 요약해서 새 방으로 이어가기 (Figma v0.3.0 24–25) ----------
// What the AIs still see. Same filter and limit as src/continueRoom.js contextInfo.
const HIDDEN_KINDS = new Set(['manual', 'skill', 'summary', 'continued']);
function roomContext(r) {
  const limit = r.context?.limit || 60;
  const total = (r.messages || []).filter((m) => !m.error && !HIDDEN_KINDS.has(m.kind)).length;
  return { total, hidden: Math.max(0, total - limit) };
}

function summaryMsgEl(m) {
  const div = el('div', 'msg summary');
  const by = m.meta?.by ? ` · ${m.meta.by}가 씀` : '';
  const label = el('span', 'label', '이전 방 요약');
  label.title = `${m.meta?.from || ''}${m.meta?.messages ? ` · 글 ${m.meta.messages}개` : ''}${by}`;
  div.append(label, el('span', 'text', m.content));
  return div;
}

function roomLinkLineEl(text, roomId, linkText) {
  const div = el('div', 'msg system');
  div.append(`${text} · `);
  const a = el('a', 'room-link', linkText);
  a.href = '#';
  a.onclick = (e) => {
    e.preventDefault();
    if (roomId) openRoom(roomId);
  };
  div.appendChild(a);
  return div;
}

function renderContinue() {
  const r = state.room;
  if (!r) return;
  const bar = $('#continue-bar');
  const ctx = roomContext(r);
  const archived = !!r.archived;
  const suggest = !archived && ctx.hidden > 0 && !r.continueDismissed && !r.continuedTo;
  bar.hidden = !archived && !suggest;
  $('#continue-open').hidden = archived;
  $('#continue-later').hidden = archived;
  $('#continue-goto').hidden = !archived || !r.continuedTo;
  $('#continue-unarchive').hidden = !archived;
  if (archived) {
    $('#continue-title').textContent = '이 방은 보관했어요';
    $('#continue-text').textContent = r.continuedTo ? `새 글은 못 써요. 이어지는 대화는 ${r.continuedTo.title}에 있어요.` : '새 글은 못 써요.';
  } else if (suggest) {
    $('#continue-title').textContent = '이 방이 길어졌어요';
    $('#continue-text').textContent = `글이 ${ctx.total}개라 AI에게는 최근 글만 보내고 있어요. 요약해서 이어가면 처음 정한 내용도 다시 챙겨요.`;
  }
  $('#composer').hidden = archived;
  // The first message of a continued room links back to where it came from.
  const first = $('#messages .msg.summary');
  if (first && r.continuedFrom && !$('#messages .continued-from')) {
    const line = roomLinkLineEl(`${r.continuedFrom.title}에서 이어졌어요`, r.continuedFrom.id, '원래 방 보기');
    line.classList.add('continued-from');
    first.before(line);
  }
}

$('#continue-later').onclick = async () => {
  const room = await api('PATCH', `/api/rooms/${state.room.id}`, { continueDismissed: true });
  state.room.continueDismissed = room.continueDismissed;
  renderContinue();
};
$('#continue-goto').onclick = () => state.room?.continuedTo && openRoom(state.room.continuedTo.id);
$('#continue-unarchive').onclick = async () => {
  if (!confirm('보관을 풀면 이 방에 다시 글을 쓸 수 있어요. 이어간 새 방은 그대로 있어요.')) return;
  const room = await api('PATCH', `/api/rooms/${state.room.id}`, { archived: false });
  state.room.archived = room.archived;
  renderContinue();
  renderSummary();
  loadRooms();
};

let continueAbort = null;
function continueCount() {
  $('#continue-count').textContent = `${$('#continue-summary').value.length.toLocaleString()} / 2,000자`;
  $('#continue-create').disabled = !$('#continue-summary').value.trim() || !!continueAbort;
}
function continueProgress(p) {
  if (!continueAbort || !p?.of) return;
  const writer = $('#continue-writer').selectedOptions[0]?.textContent || '진행 담당';
  $('#continue-by').textContent = p.of > 1 ? `${writer}가 글을 앞에서부터 나눠 읽는 중이에요 · ${Math.min(p.step, p.of)}/${p.of}` : `${writer}가 요약을 쓰는 중이에요`;
}
function continueBusy(on) {
  $('#continue-summary').readOnly = on;
  $('#continue-stop').hidden = !on;
  $('#continue-redraft').disabled = on;
  $('#continue-writer').disabled = on;
  continueCount();
}
async function draftContinue() {
  const r = state.room;
  const by = $('#continue-writer').value;
  const name = $('#continue-writer').selectedOptions[0]?.textContent || '진행 담당';
  $('#continue-fail').hidden = true;
  $('#continue-error').hidden = true;
  $('#continue-manual').hidden = true;
  $('#continue-summary').hidden = false;
  $('#continue-summary').value = '';
  $('#continue-summary').placeholder = '요약을 쓰는 중이에요. 보통 30초쯤 걸려요.';
  $('#continue-by').textContent = `${name}가 글 ${roomContext(r).total}개를 읽고 요약하는 중이에요`;
  continueAbort = new AbortController();
  continueBusy(true);
  try {
    const res = await fetch(`/api/rooms/${r.id}/continue/draft`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(by ? { by } : {}),
      signal: continueAbort.signal,
    });
    const out = await res.json();
    if (!res.ok) throw new Error(out.error || '요약을 받지 못했어요');
    $('#continue-summary').value = out.summary;
    $('#continue-by').textContent = `${out.by.name}가 썼어요 · 글 ${out.messages}개 · 고쳐도 돼요`;
  } catch (e) {
    if (e.name === 'AbortError') {
      $('#continue-by').textContent = '멈췄어요. 다시 쓰게 하거나 직접 써도 돼요.';
    } else {
      $('#continue-summary').hidden = true;
      $('#continue-fail').hidden = false;
      $('#continue-fail-text').textContent = `${e.message}. 방 글은 그대로 있어요. 다른 AI에게 맡기거나, 요약을 직접 써서 이어갈 수 있어요.`;
      $('#continue-by').textContent = '';
      $('#continue-manual').hidden = false;
    }
  } finally {
    continueAbort = null;
    $('#continue-summary').placeholder = '목표:\n정한 것:\n끝난 일:\n남은 일:\n열린 질문:';
    continueBusy(false);
  }
}
$('#continue-open').onclick = () => {
  const r = state.room;
  if (!r) return;
  const m = /^(.*?)\s*·\s*(\d+)$/.exec(r.title || '');
  $('#continue-name').value = m ? `${m[1]} · ${Number(m[2]) + 1}` : `${r.title || '새 대화방'} · 2`;
  const sel = $('#continue-writer');
  sel.innerHTML = '';
  for (const p of r.participants.filter((x) => x.enabled !== false && x.provider !== 'manual')) {
    const o = el('option', '', p.name);
    o.value = p.id;
    sel.appendChild(o);
  }
  if (r.leadId && [...sel.options].some((o) => o.value === r.leadId)) sel.value = r.leadId;
  const open = (r.tasks || []).filter((t) => t.state !== 'done').length;
  $('#carry-tasks-label').textContent = open ? `작업 보드에 남은 일 ${open}개` : '작업 보드에 남은 일 (없음)';
  $('#carry-tasks').disabled = !open;
  $('#carry-tasks').checked = !!open;
  $('#carry-skills').checked = true; // no room overrides: the new room follows the library like this one
  $('#continue-dialog').showModal();
  if (sel.options.length) draftContinue();
  else {
    $('#continue-summary').hidden = false;
    $('#continue-by').textContent = '요약을 써 줄 AI가 없어요. 직접 써 주세요.';
    continueCount();
  }
};
$('#continue-redraft').onclick = () => draftContinue();
$('#continue-writer').onchange = () => draftContinue();
$('#continue-stop').onclick = () => continueAbort?.abort();
$('#continue-manual').onclick = () => {
  $('#continue-fail').hidden = true;
  $('#continue-summary').hidden = false;
  $('#continue-summary').value = '목표: \n정한 것: \n끝난 일: \n남은 일: \n열린 질문: ';
  $('#continue-by').textContent = '직접 쓰는 중';
  $('#continue-summary').focus();
  continueCount();
};
$('#continue-summary').addEventListener('input', continueCount);
$('#continue-dialog').addEventListener('close', () => continueAbort?.abort());
$('#continue-create').onclick = async () => {
  const r = state.room;
  $('#continue-error').hidden = true;
  try {
    const next = await api('POST', `/api/rooms/${r.id}/continue`, {
      title: $('#continue-name').value,
      summary: $('#continue-summary').value,
      by: { name: ($('#continue-by').textContent.match(/^(.+?)가 썼어요/) || [])[1] || '' },
      carry: Object.fromEntries(['rules', 'team', 'skills', 'tasks', 'recent'].map((k) => [k, $(`#carry-${k}`).checked && !$(`#carry-${k}`).disabled])),
    });
    $('#continue-dialog').close();
    await loadRooms();
    await openRoom(next.id);
  } catch (e) {
    $('#continue-error').textContent = e.message;
    $('#continue-error').hidden = false;
  }
};
