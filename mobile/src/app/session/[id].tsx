// Read one session: live from the Mac, or the synced copy.
import { useEffect, useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { useApp, ago } from '../../lib/app';
import { Body, Header, Screen, T } from '../../ui/components';
import { colors, type } from '../../ui/theme';

type Msg = { role: string; content: string; timestamp?: string };

export default function SessionScreen() {
  const { id, live } = useLocalSearchParams<{ id: string; live?: string }>();
  const { store, mac } = useApp();
  const [s, setS] = useState<{ title: string; source?: string; updatedAt?: string; messages: Msg[] } | null>(live ? null : store.sessions.get(id) || null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (live && mac) mac.session(id).then(setS, (e) => setError(e.message));
  }, [id, live, mac]);
  return (
    <Screen edges={['bottom']}>
      <Header title={s?.title || '세션'} sub={s ? `${s.source || ''} · ${ago(s.updatedAt)} · 읽기 전용` : error || '불러오는 중'} />
      <Body>
        {(s?.messages || []).slice(-200).map((m, i) => (
          <View key={i} style={m.role === 'user' ? { backgroundColor: colors.surface2, borderRadius: 10, padding: 12 } : null}>
            <T style={type.caption}>{m.role === 'user' ? '나' : 'AI'}</T>
            <T selectable style={type.body}>
              {String(m.content).slice(0, 4000)}
            </T>
          </View>
        ))}
      </Body>
    </Screen>
  );
}
