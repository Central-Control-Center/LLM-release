// M08 AI와 팀 (Figma v0.3.0): the Mac's AI 상태 tab and 팀 구성 in one screen.
// Top: one status row per AI (tap → M08-1, bell → mute). Below: room rules, skills,
// handoffs, "나에게 물어볼 일", connected AIs to add, delete room.
import { router, useLocalSearchParams } from 'expo-router';
import { Alert } from 'react-native';
import { useApp, ago } from '../../../lib/app';
import { connectedProviders } from '../../../core/providers';
import { routeLabel } from '../../../core/answer';
import { aiStatus, ASK_FOR, cleanAskFor, makeParticipant, ROLE_LABEL, ruleLines } from '../../../core/rooms';
import { AIStatusRow, Body, Button, Header, ListRow, Screen, SectionLabel, T, ToggleRow } from '../../../ui/components';
import { colors, type } from '../../../ui/theme';

export default function People() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { store, runner, skills, answerer } = useApp();
  const room = store.getRoom(id);
  if (!room) return null;
  const save = (patch: Partial<typeof room>) => store.saveRoom({ ...room, ...patch });
  const missing = connectedProviders(store.getSettings()).filter((p) => !room.participants.some((x) => x.provider === p.id));
  const askFor = cleanAskFor(room.askFor);
  const rows = aiStatus(room, runner.typingIn(room.id), (id) => routeLabel(answerer, id, store.getSettings()));
  const roomSkills = skills.forRoom(room).filter((s) => s.inRoom);
  return (
    <Screen edges={['bottom']}>
      <Header title="AI와 팀" sub={`${room.title} · AI ${room.participants.length}명`} />
      <Body style={{ gap: 2 }}>
        <T style={[type.caption, { marginBottom: 6 }]}>이름을 누르면 부를 이름, 역할, 진행 방식을 바꿔요. 종을 끄면 그 AI 글은 알림 없이 와요.</T>
        {rows.map((r) => (
          <AIStatusRow
            key={r.p.id}
            name={r.p.name}
            roomRole={ROLE_LABEL[r.role]}
            status={r.status}
            note={r.note}
            role={[r.p.llm || r.p.name, r.p.strengths, r.p.autonomy === 'ask' ? '물어보고 진행' : '혼자 진행'].filter(Boolean).join(' · ')}
            meta={r.status === 'off' ? r.note : r.lastPostAt ? `마지막 글 ${ago(r.lastPostAt)} · 보낸 글 ${r.posts}개` : '아직 쓴 글이 없어요'}
            where={r.where}
            muted={!!r.p.muted}
            onPress={() => router.push(`/room/${room.id}/ai/${r.p.id}`)}
            onBell={() => save({ participants: room.participants.map((x) => (x.id === r.p.id ? { ...x, muted: !x.muted } : x)) })}
          />
        ))}

        <SectionLabel>이 방 설정</SectionLabel>
        <ListRow
          title="방 규칙과 진행 지침"
          meta={ruleLines(room.rules).length ? `방 규칙 ${ruleLines(room.rules).length}줄 · 진행 지침 ${ruleLines(room.leadRules).length}줄` : '아직 방 규칙이 없어요 · 정하거나 AI에게 초안을 받아요'}
          metaColor={ruleLines(room.rules).length ? undefined : colors.accentText}
          onPress={() => router.push(`/room/${room.id}/rules`)}
        />
        <ListRow
          title="이 방에서 쓸 스킬"
          meta={skills.list().length ? `${roomSkills.length}개 켜짐 · ${room.skills && Object.keys(room.skills).length ? '이 방만 따로 정했어요' : '보관함 설정을 따라요'}` : '보관함이 비어 있어요'}
          onPress={() => router.push(`/room/${room.id}/skills`)}
        />
        <ToggleRow title="못 하는 일은 다른 AI에게 넘기기" value={room.handoff !== false} onChange={(v) => save({ handoff: v })} />

        <SectionLabel>나에게 물어볼 일</SectionLabel>
        <T style={type.caption}>혼자 진행하는 AI도 아래 일은 먼저 물어봐요.</T>
        {Object.entries(ASK_FOR).map(([k, label]) => (
          <ToggleRow key={k} title={label} value={askFor.includes(k)} onChange={(v) => save({ askFor: v ? [...askFor, k] : askFor.filter((x) => x !== k) })} />
        ))}

        {missing.length ? <SectionLabel>연결된 AI 추가</SectionLabel> : null}
        {missing.map((p) => (
          <ListRow key={p.id} title={p.label.replace(/ API$/, '')} meta="눌러서 이 방에 넣기" metaColor={colors.accentText} onPress={() => save({ participants: [...room.participants, makeParticipant({ name: p.label.replace(/ API$/, ''), provider: p.id, model: p.defaultModel }, room.participants.length)] })} />
        ))}
        <Button
          label="대화방 지우기"
          kind="danger"
          style={{ marginTop: 24, alignSelf: 'flex-start' }}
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
