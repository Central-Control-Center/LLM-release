// Data shapes shared with the Mac app (src/rooms.js). Rooms and messages sync
// between devices as-is, so field names must stay the same.

export type Author =
  | { type: 'human'; id: 'human'; name: string }
  | { type: 'agent'; id: string; name: string; provider?: string; model?: string }
  | { type: 'system'; id: string; name: string }
  | { type: 'import'; id: string; name: string };

export type ImageRef = { id: string; mime: string };

export type Message = {
  id: string;
  createdAt: string;
  author: Author;
  content: string;
  kind?: string; // 'synthesis' = the lead's final answer, 'numcheck', 'coverage', 'plan', …
  error?: boolean;
  images?: ImageRef[];
  ms?: number;
  [extra: string]: unknown;
};

export type Participant = {
  id: string;
  name: string;
  provider: string;
  model: string;
  persona: string;
  color: string;
  enabled: boolean;
  strengths: string;
  weaknesses: string;
  auto: boolean;
  share: 'all' | 'recent' | 'minimal';
  shareImages: boolean;
  role: 'worker' | 'reviewer';
  // Nickname / LLM name, 진행 방식 and bell (Figma v0.3.0 M08-1, same as the Mac).
  llm?: string;
  autonomy?: 'auto' | 'ask';
  muted?: boolean;
  lastSeenAt?: string;
};

export type RoomMode = 'lead' | 'compare' | 'debate' | string;

export type Room = {
  id: string;
  title: string;
  topic: string;
  rules?: string;
  leadRules?: string;
  // 내 기본 지침 in this room (Figma v0.3.0 27): all, all but instructionsSkip, or none.
  instructionsMode?: 'follow' | 'some' | 'off';
  instructionsSkip?: string[];
  aiInstructions?: boolean; // false = AI별 기본 지침 off in this room
  mode: RoomMode;
  autoParticipants?: boolean;
  leadId?: string | null;
  coLeadId?: string | null;
  handoff?: boolean; // an AI may pass work it can't do to another AI in the room
  askFor?: string[]; // "나에게 물어볼 일" keys (core/rooms.ts ASK_FOR)
  skills?: Record<string, boolean>; // per-room skill switches over the library
  respondWhen?: string;
  followUpRounds?: number;
  numberCheck?: boolean;
  coverageCheck?: boolean;
  participants: Participant[];
  messages: Message[];
  createdAt: string;
  updatedAt: string;
  [field: string]: unknown;
};

// A CLI / app session snapshot another device (the Mac) uploaded through sync.
export type SessionSnapshot = {
  id: string;
  source: string;
  title: string;
  project?: string;
  startedAt?: string;
  updatedAt?: string;
  device?: string;
  messageCount?: number;
  truncated?: number;
  messages: { role: string; content: string; timestamp?: string }[];
};

// Simple async key/value persistence (a file per key on the phone, a Map in tests).
export interface KV {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
  keys(prefix: string): Promise<string[]>;
}
