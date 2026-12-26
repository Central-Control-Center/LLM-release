// One line per AI in a room for the "AI 상태" tab (Figma v0.3.0 screen 18):
// what it is called, its role, what it is doing now, when it last showed up and wrote,
// how many messages it has sent, how it gets new turns, and whether its bell is on.
import { pickLead } from './rooms.js';
import { connectLabel } from './hooks.js';

export const QUIET_MS = 30 * 60 * 1000; // waiting longer than this reads as 뜸함

function roleOf(room, p) {
  if (p.role === 'reviewer') return 'reviewer';
  if ((room.mode || 'lead') === 'lead') {
    if (p.id === room.leadId || p.id === room.coLeadId) return 'lead';
    if (!room.leadId && pickLead({ ...room, messages: [] })?.id === p.id) return 'lead';
  }
  return 'worker';
}

const hours = (ms) => (ms >= 3600000 ? `${Math.floor(ms / 3600000)}시간째` : `${Math.max(1, Math.floor(ms / 60000))}분째`);

// live = { typing: [agentId], waiting: [{ agentId, since }] } from RoomRunner.live()
export function aiStatus(room, live = {}, settings = {}, now = Date.now()) {
  const typing = new Set(live.typing || []);
  return room.participants.map((p) => {
    const mine = room.messages.filter((m) => m.author?.type === 'agent' && m.author.id === p.id);
    const ok = mine.filter((m) => !m.error);
    const last = mine.at(-1);
    const lastPostAt = ok.at(-1)?.createdAt || null;
    const seen = [last?.createdAt, p.lastSeenAt].filter(Boolean).sort().at(-1) || null;
    const wait = (live.waiting || []).find((w) => w.agentId === p.id);
    let status = 'idle';
    let note = '';
    if (p.enabled === false) {
      status = 'off';
      note = '이 방에서 꺼 두었어요';
    } else if (wait) {
      const ms = now - Date.parse(wait.since);
      if (ms >= QUIET_MS) {
        status = 'quiet';
        note = `${hours(ms)} 답이 없어요`;
      } else {
        status = 'waiting';
        note = '답을 기다리는 중';
      }
    } else if (typing.has(p.id)) status = 'working';
    else if (last?.error) {
      status = 'quiet';
      note = '마지막 답이 실패했어요';
    }
    return {
      id: p.id,
      name: p.name,
      llm: p.llm || p.name,
      color: p.color,
      provider: p.provider,
      role: roleOf(room, p),
      autonomy: p.autonomy === 'ask' ? 'ask' : 'auto',
      strengths: p.strengths || '',
      muted: !!p.muted,
      enabled: p.enabled !== false,
      status,
      note,
      lastSeenAt: seen,
      lastPostAt,
      posts: ok.length,
      connect: connectLabel(p, settings),
    };
  });
}
