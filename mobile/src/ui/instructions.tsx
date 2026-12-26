// Pieces shared by the 지침 screens (Figma v0.3.0 M11 · M11-1 · M11-2).
import { View } from 'react-native';
import { PROVIDERS } from '../core/providers';
import { llmNameOf, parseAiInstructions } from '../core/rooms';
import type { AppStore } from '../core/store';
import { T } from './components';
import { colors, type } from './theme';

// Every AI the person meets on this phone: connected with a key, already in a room, or with saved 지침.
export function instructionAis(store: AppStore) {
  const s = store.getSettings();
  const map = parseAiInstructions(s.AI_INSTRUCTIONS);
  const out = new Map<string, { name: string; text: string }>();
  const add = (name: string) => {
    const k = name.toLowerCase();
    if (!out.has(k)) out.set(k, { name, text: map[Object.keys(map).find((x) => x.toLowerCase() === k) || ''] || '' });
  };
  for (const p of Object.values(PROVIDERS)) if (s[p.keyName]) add(llmNameOf({ provider: p.id }));
  for (const r of store.listRooms()) for (const p of r.participants) if (p.provider !== 'mock') add(p.llm || llmNameOf(p));
  for (const name of Object.keys(map)) add(name);
  return [...out.values()];
}

export function OrderStep({ n, title, note, highlight, isNew }: { n: string; title: string; note?: string; highlight?: boolean; isNew?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', gap: 12, paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.border }}>
      <T style={[type.code, { width: 20, color: highlight || isNew ? colors.accentText : colors.textMuted }]}>{n}</T>
      <View style={{ flex: 1, gap: 2 }}>
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
          <T style={type.bodyStrong}>{title}</T>
          {isNew ? <T style={[type.caption, { color: colors.accentText }]}>새로</T> : null}
        </View>
        {note ? <T style={[type.caption, highlight ? { color: colors.accentText } : null]}>{note}</T> : null}
      </View>
    </View>
  );
}
