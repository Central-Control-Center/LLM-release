// M04 새 대화방: phone AIs and Mac-only AIs in two groups.
import { useState } from 'react';
import { router } from 'expo-router';
import { Pressable, View } from 'react-native';
import { useApp } from '../lib/app';
import { connectedProviders, MAC_ONLY } from '../core/providers';
import { makeRoom } from '../core/rooms';
import { Body, Button, Field, Header, Screen, SectionLabel, T, ToggleRow } from '../ui/components';
import { colors, type } from '../ui/theme';

const MODES = [
  ['lead', '팀장 모드'],
  ['compare', '답 비교'],
  ['debate', '토론'],
] as const;
const ROLE = ['팀장', '작업', '검수'];

export default function NewRoom() {
  const { store, macStatus } = useApp();
  const phone = connectedProviders(store.getSettings());
  const [topic, setTopic] = useState('');
  const [mode, setMode] = useState<string>('lead');
  const [on, setOn] = useState<Record<string, boolean>>(Object.fromEntries(phone.map((p) => [p.id, true])));
  const [mac, setMac] = useState<Record<string, boolean>>({});
  const picked = phone.filter((p) => on[p.id]);

  const create = async () => {
    const participants = [
      ...picked.map((p) => ({ name: p.label.replace(/ API$/, ''), provider: p.id, model: p.defaultModel, auto: true })),
      ...Object.entries(mac)
        .filter(([, v]) => v)
        .map(([id]) => ({ name: MAC_ONLY[id], provider: id })),
    ];
    const room = makeRoom({ title: topic.trim().slice(0, 60) || '새 대화방', topic: topic.trim(), mode, participants });
    await store.saveRoom(room);
    router.replace(`/room/${room.id}`);
  };

  return (
    <Screen edges={['bottom']}>
      <Header title="새 대화방" sub="연결된 AI가 자동으로 들어와요" action="x" actionLabel="닫기" onAction={() => router.back()} />
      <Body style={{ gap: 6 }}>
        <Field label="주제" value={topic} onChangeText={setTopic} placeholder="예: 이번 주말 부산 여행 계획" />
        <SectionLabel>방식</SectionLabel>
        <View style={{ flexDirection: 'row', gap: 20 }}>
          {MODES.map(([id, label]) => (
            <Pressable key={id} onPress={() => setMode(id)} style={{ paddingVertical: 8, borderBottomWidth: 2, borderBottomColor: mode === id ? colors.text : 'transparent' }}>
              <T style={[type.label, { color: mode === id ? colors.text : colors.textMuted }]}>{label}</T>
            </Pressable>
          ))}
        </View>
        <SectionLabel>휴대폰에서 바로 답해요</SectionLabel>
        {phone.length ? (
          phone.map((p, i) => <ToggleRow key={p.id} title={p.label.replace(/ API$/, '')} meta={`${p.label} · ${ROLE[Math.min(i, 2)]}`} value={!!on[p.id]} onChange={(v) => setOn({ ...on, [p.id]: v })} />)
        ) : (
          <T style={type.caption}>연결된 AI가 없어요. 설정 › AI 연결에서 무료 키를 넣어 주세요.</T>
        )}
        <SectionLabel>맥이 켜져 있을 때만 답해요</SectionLabel>
        {(['claude-cli', 'codex-cli', 'gemini-cli'] as const).map((id) => (
          <ToggleRow key={id} title={MAC_ONLY[id]} meta={macStatus.state === 'none' ? '맥과 연결하면 맥에서 답해요' : '맥에서 답해요'} value={!!mac[id]} onChange={(v) => setMac({ ...mac, [id]: v })} />
        ))}
      </Body>
      <View style={{ padding: 16 }}>
        <Button label="대화방 만들기" size="lg" disabled={!picked.length && !Object.values(mac).some(Boolean)} onPress={create} />
      </View>
    </Screen>
  );
}
