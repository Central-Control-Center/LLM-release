// 긴 방 요약해서 새 방으로 이어가기 (Figma v0.3.0 screens 24–25).
//
// A room keeps every message, but each AI only gets the last MAX_CONTEXT_MESSAGES of
// them. Once a room is past that, the AIs stop seeing how it started, so the app
// offers to have the 진행 담당 write a summary and carry on in a fresh room that
// starts from it. The old room is kept, read-only ("보관됨"), with a link forward.
import { makeRoom, makeParticipant, pickLead, MAX_CONTEXT_MESSAGES, NOT_TALK } from './rooms.js';
import { newId } from './store.js';

export const SUMMARY_MAX = 2000;
export const RECENT_CARRY = 20;
const CHUNK_CHARS = 12000; // one summary call reads at most this much transcript
const MAX_CHUNKS = 8; // very long rooms: older chunks are merged more coarsely

// Messages the AIs would see (same filter as visibleMessages, before the cut).
const shown = (room) => (room.messages || []).filter((m) => !m.error && !NOT_TALK.has(m.kind));

// How much of the room the AIs can no longer see, and whether to offer "이어가기".
export function contextInfo(room) {
  const total = shown(room).length;
  const hidden = Math.max(0, total - MAX_CONTEXT_MESSAGES);
  return { total, hidden, limit: MAX_CONTEXT_MESSAGES, suggest: hidden > 0 && !room.archived && !room.continueDismissed && !room.continuedTo };
}

export const SUMMARY_SECTIONS = ['목표', '정한 것', '끝난 일', '남은 일', '열린 질문'];

const SUMMARY_SYSTEM = [
  '여러 AI와 사람이 함께 일한 대화방의 기록을 요약하세요. 이 요약으로 새 방이 시작되고, 새 방의 AI들은 원래 기록 없이 이 요약만 봅니다.',
  `- 다섯 줄로 쓰세요. 각 줄은 "${SUMMARY_SECTIONS.join('", "')}" 중 하나로 시작하고 콜론(:) 뒤에 내용을 씁니다.`,
  '- 사람이 정한 숫자, 날짜, 금액, 이름, 기준은 빠뜨리지 말고 그대로 옮기세요.',
  '- 누가 무엇을 맡았는지, 아직 승인을 기다리는 일이 있는지 적으세요.',
  '- 대화에 없는 내용은 지어내지 마세요. 해당하는 내용이 없으면 "없음"이라고 쓰세요.',
  `- 전체 ${SUMMARY_MAX}자를 넘기지 마세요. 요약 말고 다른 말은 쓰지 마세요.`,
].join('\n');

function transcript(messages) {
  return messages.map((m) => `[${m.author?.name || '?'}]: ${String(m.content || '').trim()}`).join('\n');
}

// Split the transcript into pieces of about CHUNK_CHARS, keeping whole messages.
export function chunkTranscript(room) {
  const lines = shown(room).map((m) => `[${m.author?.name || '?'}]: ${String(m.content || '').trim().slice(0, CHUNK_CHARS)}`);
  const chunks = [];
  let cur = '';
  for (const l of lines) {
    if (cur && cur.length + l.length + 1 > CHUNK_CHARS) {
      chunks.push(cur);
      cur = '';
    }
    cur += (cur ? '\n' : '') + l;
  }
  if (cur) chunks.push(cur);
  // Too many pieces: glue neighbours so the number of calls stays bounded.
  while (chunks.length > MAX_CHUNKS) {
    const merged = [];
    for (let i = 0; i < chunks.length; i += 2) merged.push(chunks.slice(i, i + 2).join('\n'));
    chunks.splice(0, chunks.length, ...merged);
  }
  return chunks;
}

export function cleanSummary(text) {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.replace(/^\s*(\d+[.)]|[-•·*])\s*/, '').trimEnd())
    .filter((l, i, a) => l.trim() || (i > 0 && a[i - 1].trim()))
    .join('\n')
    .trim()
    .slice(0, SUMMARY_MAX);
}

// Who writes the summary: the AI asked for (by participant id), else the 진행 담당,
// else the first AI that can answer by itself (copy & paste AIs can't).
export function summaryWriter(room, byId) {
  const ok = (p) => p && p.enabled !== false && p.provider !== 'manual';
  const by = byId && room.participants.find((p) => p.id === byId);
  if (byId && !ok(by)) throw new Error('그 AI는 요약을 쓸 수 없어요. 키나 로그인으로 연결된 AI를 골라 주세요.');
  const ai = by || [pickLead(room), ...room.participants].find(ok);
  if (!ai) throw new Error('요약을 써 줄 AI가 없어요. 이 방에 키나 로그인으로 연결된 AI를 넣어 주세요.');
  return ai;
}

// Ask an AI for the summary. Long rooms are read in pieces: notes per piece, then one
// summary from the notes. onProgress({ step, of }) reports the pieces read.
export async function draftSummary(room, chatFn, { by, onProgress, signal } = {}) {
  const ai = summaryWriter(room, by);
  const chunks = chunkTranscript(room);
  if (!chunks.length) throw new Error('요약할 글이 아직 없어요.');
  const head = [`방 이름: ${room.title || ''}`, room.topic ? `대화 주제: ${room.topic}` : '', room.summary ? `이 방도 앞 방에서 이어졌어요. 앞 방 요약:\n${room.summary}` : '']
    .filter(Boolean)
    .join('\n');
  const call = (system, content) => {
    if (signal?.aborted) throw Object.assign(new Error('멈췄어요'), { stopped: true });
    return chatFn(ai.provider, { model: ai.model, system, messages: [{ role: 'user', content }] });
  };
  let source;
  if (chunks.length === 1) source = chunks[0];
  else {
    const notes = [];
    for (let i = 0; i < chunks.length; i++) {
      onProgress?.({ step: i + 1, of: chunks.length + 1 });
      const r = await call(
        '대화 기록 일부를 읽고, 나중에 전체 요약을 쓸 수 있게 메모하세요. 정한 것(숫자·날짜·금액·기준), 끝난 일, 남은 일, 누가 무엇을 맡았는지, 열린 질문을 짧은 줄로 적으세요. 지어내지 마세요.',
        `${head}\n\n기록 ${i + 1}/${chunks.length}:\n${chunks[i]}`,
      );
      notes.push(`(${i + 1}/${chunks.length}) ${String(r || '').trim()}`);
    }
    source = `아래는 기록을 앞에서부터 나눠 읽고 쓴 메모예요.\n${notes.join('\n\n')}`;
  }
  onProgress?.({ step: chunks.length === 1 ? 1 : chunks.length + 1, of: chunks.length === 1 ? 1 : chunks.length + 1 });
  const reply = await call(SUMMARY_SYSTEM, `${head}\n\n${source}`);
  const summary = cleanSummary(reply);
  if (!summary) throw new Error('요약을 받지 못했어요. 다시 시도하거나 다른 AI에게 맡겨 주세요.');
  return { summary, by: { id: ai.id, name: ai.name }, messages: shown(room).length };
}

export const CARRY_DEFAULTS = { rules: true, team: true, skills: true, tasks: true, recent: false };
export function cleanCarry(c) {
  const out = { ...CARRY_DEFAULTS };
  if (c && typeof c === 'object') for (const k of Object.keys(out)) if (typeof c[k] === 'boolean') out[k] = c[k];
  return out;
}

// Make the new room from the summary and archive the old one. Returns both rooms.
// Room-address keys (AIs that joined through the room's MCP address) never carry over:
// a key opens one room only, so the person makes a new one for the new room.
export function continueRoom(room, { title, summary, carry, by } = {}) {
  if (room.archived) throw Object.assign(new Error('이미 보관한 방이에요.'), { status: 409 });
  const text = cleanSummary(summary);
  if (!text) throw Object.assign(new Error('요약이 비어 있어요.'), { status: 400 });
  const c = cleanCarry(carry);
  const newTitle = String(title || '').trim().slice(0, 80) || nextTitle(room.title);
  const next = makeRoom({
    title: newTitle,
    topic: room.topic,
    rules: c.rules ? room.rules : '',
    leadRules: c.rules ? room.leadRules : undefined,
    mode: room.mode,
    autoParticipants: room.autoParticipants,
    respondWhen: room.respondWhen,
    followUpRounds: room.followUpRounds,
    numberCheck: room.numberCheck,
    coverageCheck: room.coverageCheck,
    handoff: room.handoff,
    askFor: room.askFor,
  });
  if (c.team) {
    // Same people, fresh ids are not needed: participant ids only matter inside one room.
    next.participants = (room.participants || []).map((p) => makeParticipant(p));
    next.leadId = room.leadId || null;
    next.coLeadId = room.coLeadId || null;
  }
  if (c.rules) {
    // 내 기본 지침 예외 and the AI 기본 지침 switch belong to the room's rules.
    if (room.instructionsMode && room.instructionsMode !== 'follow') next.instructionsMode = room.instructionsMode;
    if (room.instructionsSkip?.length) next.instructionsSkip = [...room.instructionsSkip];
    if (room.aiInstructions === false) next.aiInstructions = false;
  }
  if (c.skills && room.skills) next.skills = { ...room.skills };
  if (room.workFolder) next.workFolder = room.workFolder;
  if (c.tasks) {
    const open = (room.tasks || []).filter((t) => t.state !== 'done');
    if (open.length) next.tasks = open.map((t) => ({ ...t }));
  }
  next.summary = text;
  next.continuedFrom = { id: room.id, title: room.title };
  const now = new Date().toISOString();
  next.messages.push({
    id: newId('m_'),
    createdAt: now,
    kind: 'summary',
    author: { type: 'system', id: 'system', name: '이전 방 요약' },
    content: text,
    meta: { by: by?.name || '', from: room.title, messages: shown(room).length },
  });
  if (c.recent) {
    for (const m of shown(room).slice(-RECENT_CARRY)) {
      const { images, ...rest } = m;
      next.messages.push({ ...rest, id: newId('m_'), carried: true });
    }
  }
  room.archived = true;
  room.archivedAt = now;
  room.continuedTo = { id: next.id, title: next.title };
  room.messages.push({
    id: newId('m_'),
    createdAt: now,
    kind: 'continued',
    author: { type: 'system', id: 'system', name: 'System' },
    content: `요약해서 새 방으로 이어갔어요 · ${next.title}`,
    roomId: next.id,
  });
  return { room, next };
}

// "신규 기능" → "신규 기능 · 2", "신규 기능 · 2" → "신규 기능 · 3".
export function nextTitle(title) {
  const t = String(title || '새 대화방').trim();
  const m = /^(.*?)\s*·\s*(\d+)$/.exec(t);
  return m ? `${m[1]} · ${Number(m[2]) + 1}` : `${t} · 2`;
}

// Only for tests and the UI: the transcript as plain text.
export { transcript };
