// Room participants: turn AIs on/off, pick the lead, add connected AIs, delete the room.
import { router, useLocalSearchParams } from 'expo-router';
import { Alert } from 'react-native';
import { useApp } from '../../../lib/app';
import { connectedProviders, isPhoneProvider } from '../../../core/providers';
import { makeParticipant, providerLabel } from '../../../core/rooms';
import { Body, Button, Header, ListRow, Screen, SectionLabel, ToggleRow } from '../../../ui/components';
import { colors } from '../../../ui/theme';

export default function People() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { store } = useApp();
  const room = store.getRoom(id);
  if (!room) return null;
  const save = (patch: Partial<typeof room>) => store.saveRoom({ ...room, ...patch });
  const missing = connectedProviders(store.getSettings()).filter((p) => !room.participants.some((x) => x.provider === p.id));
  return (
    <Screen edges={['bottom']}>
      <Header title="참가자" sub={room.title} action="x" actionLabel="닫기" onAction={() => router.back()} />
      <Body style={{ gap: 2 }}>
        {room.participants.map((p) => (
          <ToggleRow
            key={p.id}
            title={p.name + (p.id === room.leadId ? ' · 팀장' : '')}
            meta={`${isPhoneProvider(p.provider) ? '휴대폰' : '맥에서만'} · ${providerLabel(p.provider)}${p.role === 'reviewer' ? ' · 검수' : ''}`}
            value={p.enabled}
            onChange={(v) => save({ participants: room.participants.map((x) => (x.id === p.id ? { ...x, enabled: v } : x)) })}
          />
        ))}
        <SectionLabel>팀장</SectionLabel>
        {room.participants
          .filter((p) => p.enabled && p.id !== room.leadId && isPhoneProvider(p.provider))
          .map((p) => (
            <ListRow key={p.id} title={`${p.name}를 팀장으로`} metaColor={colors.accentText} meta="팀장이 일을 나누고 마지막 답을 정리해요" onPress={() => save({ leadId: p.id })} />
          ))}
        {missing.length ? <SectionLabel>연결된 AI 추가</SectionLabel> : null}
        {missing.map((p) => (
          <ListRow key={p.id} title={p.label.replace(/ API$/, '')} meta="눌러서 이 방에 넣기" metaColor={colors.accentText} onPress={() => save({ participants: [...room.participants, makeParticipant({ name: p.label.replace(/ API$/, ''), provider: p.id, model: p.defaultModel }, room.participants.length)] })} />
        ))}
        <Button
          label="대화방 지우기"
          kind="danger"
          style={{ marginTop: 24 }}
          onPress={() =>
            Alert.alert('대화방 지우기', '동기화 중이면 다른 기기에서도 지워져요.', [
              { text: '취소', style: 'cancel' },
              { text: '지우기', style: 'destructive', onPress: async () => (await store.deleteRoom(room.id), router.dismissAll(), router.replace('/')) },
            ])
          }
        />
      </Body>
    </Screen>
  );
}
