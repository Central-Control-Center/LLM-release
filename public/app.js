// Front-end for LLM Control Center (vanilla JS, no build step).
// Layout and look follow the Figma page v0.1.0 (text and divider lines, no colored side lines or badges).
import { createTour, isTourDone } from './tour.js';
import { createHints } from './hints.js';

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
const MODE_LABEL = { lead: '팀장 모드', compare: '비교 모드', all: '차례 모드', debate: '토론', auto: 'AI끼리 대화' };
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
const NICE_NAMES = { 'gemini-cli': 'Gemini', 'codex-cli': 'Codex', 'claude-cli': 'Claude', gemini: 'Gemini', openrouter: 'OpenRouter', groq: 'Groq', huggingface: 'HF', ollama: 'Ollama', anthropic: 'Claude', openai: 'GPT' };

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
  });
  es.addEventListener('typing', (e) => {
    const t = JSON.parse(e.data);
    if (t.done) state.typing.delete(t.agentId);
    else state.typing.set(t.agentId, t.name);
    $('#typing').textContent = state.typing.size ? `${[...state.typing.values()].join(', ')} 입력 중…` : '';
  });
  es.addEventListener('status', (e) => setStatus(JSON.parse(e.data)));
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

const KIND_SUB = { synthesis: '최종 답', review: '검수', fix: '수정', adjudication: '팀장 판정', verdict: '심판 판정' };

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
  if (type === 'system') return m.kind ? lineEl(null, m.author.name, m.content) : el('div', 'msg system', m.content);

  // AI (room agent, or an AI in an imported/viewed session)
  const parts = [];
  if (m.debate) parts.push(m.debate.position, `${m.debate.round}라운드`);
  if (KIND_SUB[m.kind]) parts.push(KIND_SUB[m.kind]);
  let title = '';
  if (type === 'agent') {
    if (m.pasted) parts.push('앱에서 붙여 넣음');
    else if (!parts.length) parts.push(m.author.provider);
    title = `${m.author.provider}/${m.author.model || '-'}${m.ms ? ` · ${(m.ms / 1000).toFixed(1)}초` : ''}`;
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
  if (m.editId || m.editError) {
    const wrap = el('div', 'msg-wrap');
    wrap.append(div, editBlockEl(m));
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
  const empty = !state.room.messages.some((m) => m.author.type !== 'system');
  for (const m of state.room.messages) placeMessage(box, m);
  if (empty) box.appendChild(roomStartEl());
  $('#input').placeholder = empty ? '첫 메시지를 입력하세요' : '메시지를 입력하세요. @이름으로 특정 AI만 부를 수 있어요';
  box.scrollTop = box.scrollHeight;
}

function appendMessage(m) {
  const box = $('#messages');
  $('.room-start', box)?.remove();
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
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
    mode === 'lead' ? (lead ? `팀장 ${lead.name}` : '팀장 자동') : MODE_LABEL[mode],
    r.respondWhen === 'mention' ? '@이름으로 부를 때만 답' : '메시지마다 답',
    r.followUpRounds ? `답한 뒤 ${r.followUpRounds}라운드 더` : '',
    checks.length ? `${checks.join('과 ')} 켜짐` : '',
    r.autoParticipants !== false ? '연결된 AI 자동 참여' : '',
    r.workFolder ? `실제 작업 모드 · ${shortProject(r.workFolder)}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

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
  const isLead = state.room?.leadId && state.room.leadId === p.id && (state.room.mode || 'lead') === 'lead';
  if (pr && !pr.configured && provider !== 'mock' && provider !== 'manual') {
    return `연결 끊김 · ${provider.endsWith('-cli') ? `${provider.replace(/-cli$/, '')} login 필요` : '키 필요'}`;
  }
  const label = provider === 'manual' ? '복사·붙여넣기' : (pr?.label || provider).replace(/\s*\(.*\)$/, '');
  return `${label} · ${isLead ? '팀장' : ROLE_LABEL[role] || '작업'}`;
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
  ai: { title: 'AI 연결', desc: '이 컴퓨터에서 바로 쓸 수 있는 AI를 찾아, 원하는 조건에 맞춰 추천해 드려요.', action: '다시 확인' },
  sync: { title: '계정 · 기기 동기화', desc: '내 다른 기기와 대화방, 세션 기록을 주고받아요.' },
  notify: { title: '알림', desc: 'AI가 내 답을 기다리거나 맡긴 일이 끝나면 알려 드려요.', action: '알림 보내 보기' },
  work: { title: '실제 작업 모드', desc: '허락한 폴더 안에서만 AI가 파일을 고칠 수 있게 해요. 기본은 꺼져 있고, 그때 AI는 대화만 해요.' },
  advanced: { title: '고급 설정', desc: '키와 주소를 직접 넣거나, 목록에 없는 앱의 세션 폴더를 추가해요.' },
};
function showSettingsSection(section) {
  state.settingsSection = section;
  $$('#settings-nav li').forEach((li) => li.classList.toggle('active', li.dataset.section === section));
  for (const k of Object.keys(SECTIONS)) $(`#set-${k}`).classList.toggle('hidden', k !== section);
  const s = SECTIONS[section];
  $('#settings-title').textContent = s.title;
  $('#settings-desc').textContent = s.desc;
  $('#setup-refresh').hidden = !s.action;
  if (s.action) $('#setup-refresh').textContent = s.action;
  if (section === 'ai') loadSetup();
  if (section === 'notify') loadNotify();
  if (section === 'work') loadWork();
  if (section === 'sync') loadSync().then((x) => x.signedIn && loadSyncDevices());
  if (section === 'advanced') loadSettings();
}
$$('#settings-nav li').forEach((li) => (li.onclick = () => showSettingsSection(li.dataset.section)));
$('#setup-refresh').onclick = () => (state.settingsSection === 'notify' ? testNotify() : loadSetup());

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
async function loadSync() {
  const s = await api('GET', '/api/sync');
  $('#nav-sync-meta').textContent = s.signedIn ? `${s.username} · ${s.lastError ? '오류' : s.syncing ? '동기화 중' : '켜짐'}` : '로그인하지 않음';
  $('#sync-out').classList.toggle('hidden', s.signedIn);
  $('#sync-in').classList.toggle('hidden', !s.signedIn);
  if (!s.signedIn) return s;
  $('#sync-user').textContent = s.username;
  $('#sync-device').textContent = s.deviceName;
  $('#sync-opt-sessions').checked = s.options.sessions;
  $('#sync-opt-secrets').checked = s.options.secrets;
  $('#sync-status').textContent = s.syncing
    ? '동기화 중…'
    : s.lastError
      ? `동기화 오류: ${s.lastError}`
      : `${s.lastSyncAt ? '마지막 동기화 ' + fmtTime(s.lastSyncAt) : '아직 동기화 전'}${s.pending ? ` · 보낼 변경 ${s.pending}개` : ''} · ${s.server}`;
  return s;
}
async function loadSyncDevices() {
  const ul = $('#sync-devices');
  try {
    const { devices } = await api('GET', '/api/sync/devices');
    ul.innerHTML = '';
    for (const d of devices) {
      const li = el('li');
      li.appendChild(el('span', '', `${d.name}${d.current ? ' (이 기기)' : ''}`));
      li.appendChild(el('span', 'caption muted', `마지막 접속 ${fmtTime(d.lastSeenAt || d.createdAt)}`));
      if (!d.current) {
        const b = el('button', 'ghost', '연결 끊기');
        b.onclick = async () => {
          if (!confirm(`${d.name} 기기의 로그인을 끊을까요? 그 기기의 데이터는 그대로 남아요.`)) return;
          await api('DELETE', `/api/sync/devices/${d.id}`).catch((err) => alert(err.message));
          loadSyncDevices();
        };
        li.appendChild(b);
      }
      ul.appendChild(li);
    }
  } catch (err) {
    ul.innerHTML = '';
    ul.appendChild(el('li', 'muted', `기기 목록을 불러오지 못했어요: ${err.message}`));
  }
}
$('#sync-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const action = e.submitter?.dataset.action || 'login';
  const body = Object.fromEntries(new FormData(e.target));
  $('#sync-msg').textContent = action === 'signup' ? '계정 만드는 중… (키 생성에 몇 초 걸려요)' : '로그인 중…';
  try {
    await api('POST', `/api/sync/${action}`, body);
    e.target.password.value = '';
    $('#sync-msg').textContent = '';
    await loadSync();
    loadSyncDevices();
    loadRooms();
  } catch (err) {
    $('#sync-msg').textContent = err.message;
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
  $('#sync-status').textContent = '동기화 중…';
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
for (const k of ['sessions', 'secrets']) {
  $(`#sync-opt-${k}`).onchange = async (e) => {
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
let setupNeed = 'free';
const COST_LABEL = { free: '무료', 'free-quota': '무료 (사용량 제한)', paid: '유료' };
const STATUS_LABEL = { ready: '사용 가능', 'needs-login': '로그인 필요', 'needs-key': '키 필요', 'needs-setup': '모델 필요', 'not-installed': '설치 필요' };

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
  const row = el('div', 'setup-row' + (item.fits ? '' : ' dim'));
  const head = el('div', 'head');
  head.appendChild(el('span', 'name', item.name));
  const missing = item.status === 'not-installed' && !item.fits;
  head.appendChild(el('span', `caption ${item.status === 'ready' ? 'ok' : missing ? 'muted' : 'warn'}`, missing ? '이 컴퓨터에 없음' : STATUS_LABEL[item.status] || item.status));
  head.appendChild(el('span', 'cost caption muted', [COST_LABEL[item.cost], item.where === 'local' ? '내 컴퓨터에서 실행' : ''].filter(Boolean).join(' · ')));
  row.appendChild(head);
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
  if (item.status === 'not-installed' && item.fits && (item.kind === 'cli' || item.kind === 'local')) {
    const again = el('button', 'secondary', '설치했어요, 다시 확인');
    again.onclick = () => loadSetup();
    actions.appendChild(again);
  }
  if (actions.children.length) row.appendChild(actions);
  row.appendChild(result);
  return row;
}

async function loadSetup() {
  const box = $('#setup-cards');
  box.innerHTML = '';
  box.appendChild(el('div', 'caption muted', '이 컴퓨터를 확인하는 중…'));
  const items = await api('GET', `/api/setup?need=${setupNeed}`);
  box.innerHTML = '';
  for (const item of items) box.appendChild(setupCard(item));
  state.setup = items;
  hints.refresh();
  state.providers = await api('GET', '/api/providers');
  const ready = items.filter((i) => i.status === 'ready').length;
  const install = items.filter((i) => i.status !== 'ready' && i.fits).length;
  $('#nav-ai-meta').textContent = [`${ready}개 사용 가능`, install ? `${install}개 설치 필요` : ''].filter(Boolean).join(' · ');
  renderStart();
}

$$('#need-tabs button').forEach((b) =>
  b.addEventListener('click', () => {
    setupNeed = b.dataset.need;
    $$('#need-tabs button').forEach((x) => x.classList.toggle('active', x === b));
    loadSetup();
  }),
);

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
    respondWhen: $('#room-when').value,
    followUpRounds: Number($('#room-followup').value) || 0,
  };
  state.room = { ...state.room, ...(await api('PATCH', `/api/rooms/${state.room.id}`, body)) };
  if (body.autoParticipants) state.room = { ...state.room, ...(await api('GET', `/api/rooms/${state.room.id}`)) };
  renderParticipants();
  renderRoomControls();
  loadRooms();
};
['#room-lead', '#room-auto', '#room-when', '#room-followup', '#room-numcheck', '#room-coverage'].forEach((id) => $(id).addEventListener('change', saveRoomControls));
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
}
function setRoomView(view) {
  state.roomView = view;
  $$('#room-tabs button').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  $('#board').hidden = view !== 'board';
  $('#messages').hidden = view === 'board';
  $('.chat-foot').hidden = view === 'board';
  renderRoomTabs();
  if (view === 'board') renderBoard();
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
      el('p', 'muted', '팀장 모드 방에서 일을 시키면 팀장이 나눈 일이 여기에\n할 일 → 하는 중 → 끝남 순서로 쌓여요.'),
    );
    const back = el('button', 'primary', '대화로 돌아가기');
    back.onclick = () => setRoomView('chat');
    e.appendChild(back);
    box.appendChild(e);
    return;
  }
  const lead = state.room.participants.find((p) => p.id === state.room.leadId) || state.room.participants.find((p) => p.enabled);
  box.appendChild(el('p', 'caption muted', `${lead ? `팀장 ${subj(lead.name)}` : '팀장이'} 나눠 맡긴 일이에요. 일을 누르면 그 일을 하던 대화로 가요.`));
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
    act.append(iconEl('check'), el('span', 'caption ok', `고쳤어요 · ${time(d.appliedAt)} · 파일 ${n}개`));
    const undo = el('button', 'ghost', '되돌리기');
    undo.onclick = () => call('revert');
    act.appendChild(undo);
  } else if (d.state === 'rejected') act.appendChild(el('span', 'caption muted', '거절했어요. 파일은 그대로예요.'));
  else if (d.state === 'reverted') act.appendChild(el('span', 'caption muted', `되돌렸어요 · ${time(d.revertedAt)}`));
  else if (d.state === 'conflict') act.appendChild(el('span', 'caption warn', `요청 뒤에 바뀐 파일이 있어서 적용하지 않았어요: ${(d.conflict || []).join(', ')}`));
  b.appendChild(act);
}
async function showDiff(id, b) {
  const old = $('.edit-diff', b);
  if (old) return old.remove();
  const d = await api('GET', `/api/approvals/${id}`);
  const box = el('div', 'edit-diff');
  for (const f of d.files) {
    box.appendChild(el('div', 'label', f.path));
    const pre = el('pre', 'diff');
    const before = new Set((f.before || '').split('\n'));
    const after = new Set(f.after.split('\n'));
    for (const l of (f.before || '').split('\n')) if (!after.has(l)) pre.appendChild(el('div', 'del', '− ' + l));
    for (const l of f.after.split('\n')) if (!before.has(l)) pre.appendChild(el('div', 'add', '+ ' + l));
    if (!pre.childElementCount) pre.appendChild(el('div', 'muted', '(줄 순서만 바뀌었어요)'));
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
  $('#ntfy-box').hidden = !notifyPrefs.ntfy;
  $('#ntfy-topic').textContent = notifyPrefs.ntfyTopic ? `${notifyPrefs.ntfyServer.replace(/^https:\/\//, '')}/${notifyPrefs.ntfyTopic}` : '';
  updateNotifyNav();
}
function updateNotifyNav() {
  if (!notifyPrefs) return;
  const where = [notifyPrefs.mac && '맥', notifyPrefs.phone && '휴대폰', notifyPrefs.ntfy && 'ntfy'].filter(Boolean);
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
$('#ntfy-copy').onclick = () => navigator.clipboard?.writeText($('#ntfy-topic').textContent);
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
