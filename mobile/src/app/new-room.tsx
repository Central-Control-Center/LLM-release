// M04 새 대화방: phone AIs and Mac-only AIs in two groups.
import { useState } from 'react';
import { router } from 'expo-router';
import { Pressable, View } from 'react-native';
import { useApp } from '../lib/app';
import { connectedProviders, MAC_ONLY } from '../core/providers';
import { COMPUTER_NAMES, shortPc, waitText } from '../core/answer';
import { makeRoom } from '../core/rooms';
import { Body, Button, Field, Header, Screen, SectionLabel, T, ToggleRow } from '../ui/components';
import { colors, type } from '../ui/theme';

const MODES = [
  ['lead', '진행 담당 모드'],
  ['compare', '답 비교'],
  ['debate', '토론'],
] as const;
const ROLE = ['진행 담당', '작업', '검수'];

export default function NewRoom() {
  const { store, macStatus, answerer } = useApp();
  const phone = connectedProviders(store.getSettings());
  const [topic, setTopic] = useState('');
  const [mode, setMode] = useState<string>('lead');
  const [on, setOn] = useState<Record<string, boolean>>(Object.fromEntries(phone.map((p) => [p.id, true])));
  const [mac, setMac] = useState<Record<string, boolean>>({});
  // Where a computer AI would answer right now.
  const meta = (id: string) => {
    const r = answerer.route(id, store.getSettings());
    if (r.kind === 'computer') return `${shortPc(r.device.name)}의 구독으로 답해요`;
    if (r.kind === 'phone') return '휴대폰에서 바로 답해요';
    if (r.kind === 'api') return '지금은 API로 답해요 · 컴퓨터가 켜지면 구독으로';
    if (r.why === 'none') return macStatus.state === 'none' ? '컴퓨터 앱에 같은 아이디로 로그인하면 답해요' : '맥에서 답해요';
    return waitText(r.why, COMPUTER_NAMES[id], r.device && shortPc(r.device.name)).replace('이어서 ', '');
  };
  const picked = phone.filter((p) => on[p.id]);

  const create = async () => {
    const participants = [
      ...picked.map((p) => ({ name: p.label.replace(/ API$/, ''), provider: p.id, model: p.defaultModel, auto: true })),
      ...Object.entries(mac)
        .filter(([, v]) => v)
        .map(([id]) => ({ name: picked.some((p) => p.label.replace(/ API$/, '') === COMPUTER_NAMES[id]) ? MAC_ONLY[id] : COMPUTER_NAMES[id], provider: id })), // @names must differ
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
        <SectionLabel>컴퓨터의 구독으로 답해요</SectionLabel>
        {(['claude-cli', 'codex-cli', 'antigravity-cli'] as const).map((id) => (
          <ToggleRow key={id} title={COMPUTER_NAMES[id]} meta={meta(id)} value={!!mac[id]} onChange={(v) => setMac({ ...mac, [id]: v })} />
        ))}
      </Body>
      <View style={{ padding: 16 }}>
        <Button label="대화방 만들기" size="lg" disabled={!picked.length && !Object.values(mac).some(Boolean)} onPress={create} />
      </View>
    </Screen>
  );
}
