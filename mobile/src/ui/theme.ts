// Design tokens from the Figma file (design system › tokens, mode Dark).
export const colors = {
  bg: '#0f1115',
  surface: '#171a21',
  surface2: '#1e222b',
  border: '#2a2f3a',
  text: '#e6e8ee',
  textMuted: '#9aa2b5',
  accent: '#3d63f5',
  accentText: '#8aa2ff',
  accentTint: '#3d63f524',
  onAccent: '#ffffff',
  humanBubble: '#22305a',
  success: '#34c38f',
  successTint: '#34c38f1f',
  warning: '#e8b931',
  warningTint: '#e8b9311f',
  danger: '#f26b6b',
  dangerTint: '#f26b6b1f',
};

export const space = { 4: 4, 8: 8, 12: 12, 16: 16, 24: 24, 32: 32, 48: 48 };
export const radius = { sm: 6, md: 10, lg: 16, full: 999 };

// Text styles (Noto Sans KR in Figma; the phone uses its system Korean font).
export const type = {
  title: { fontSize: 22, fontWeight: '700' as const, lineHeight: 30, color: colors.text },
  heading: { fontSize: 16, fontWeight: '700' as const, lineHeight: 24, color: colors.text },
  body: { fontSize: 14, fontWeight: '400' as const, lineHeight: 21, color: colors.text },
  bodyStrong: { fontSize: 14, fontWeight: '500' as const, lineHeight: 21, color: colors.text },
  label: { fontSize: 13, fontWeight: '500' as const, lineHeight: 19, color: colors.text },
  caption: { fontSize: 12, fontWeight: '400' as const, lineHeight: 18, color: colors.textMuted },
  code: { fontSize: 12, fontFamily: 'Menlo', lineHeight: 18, color: colors.text },
};

// Each AI's own color (data from the design, not a token).
const IDENTITY: [RegExp, string][] = [
  [/claude|anthropic/i, '#E0895A'],
  [/gemini/i, '#5BB4F0'],
  [/codex|openai|gpt/i, '#C792EA'],
  [/muse/i, '#F2A2C4'],
  [/pickle/i, '#E8D06A'],
];
export const identityColor = (name: string, fallback = colors.textMuted) => IDENTITY.find(([re]) => re.test(name))?.[1] || fallback;

// Status bar → header gap is the same on every screen (다희, 2026-12-15).
export const HEADER_TOP = 24;
