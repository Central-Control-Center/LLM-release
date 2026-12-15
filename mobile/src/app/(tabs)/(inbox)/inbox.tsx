// M06 내 차례: approvals first, then things waiting for me, then the task board.
import { View } from 'react-native';
import { router } from 'expo-router';
import { useApp, ago } from '../../../lib/app';
import { Body, Button, Empty, Header, ListRow, MacLinkRow, Screen, SectionLabel, StatusRow } from '../../../ui/components';
import { colors } from '../../../ui/theme';

const TASK: Record<string, [string, string]> = { todo: ['할 일', colors.textMuted], doing: ['하는 중', colors.success], waiting: ['내 확인 필요', colors.warning], done: ['끝남', colors.textMuted] };

export default function InboxScreen() {
  const { inbox, macStatus, store } = useApp();
  // Rooms on this phone whose last word is an AI question to me (no Mac needed).
  const phoneWaiting = store
    .listRooms()
    .filter((r) => {
      const last = r.messages.at(-1);
      return last && last.author.type === 'agent' && !last.error && /[?？]\s*$/.test(last.content.trim());
    })
    .map((r) => ({ id: r.id, title: r.title, q: r.messages.at(-1)!.content.trim().split('\n').at(-1)!, at: r.updatedAt }));
  const approvals = (inbox?.approvals || []).filter((a) => (a.state || 'pending') === 'pending');
  const waiting = inbox?.waiting || [];
  const tasks = inbox?.tasks || [];
  const count = approvals.length + waiting.length + phoneWaiting.length;
  const empty = !count && !tasks.length;
  const byRoom = new Map<string, typeof tasks>();
  for (const t of tasks) byRoom.set(t.roomTitle, [...(byRoom.get(t.roomTitle) || []), t]);
  return (
    <Screen>
      <Header title="내 차례" sub={count ? `AI가 나를 기다리는 일 ${count}개` : '지금 기다리는 일이 없어요'} />
      <Body style={{ gap: 4 }}>
        <MacLinkRow state={macStatus.state} onConnect={() => router.push('/mac-pair')} />
        {approvals.length ? <SectionLabel>허락이 필요해요</SectionLabel> : null}
        {approvals.map((a) => (
          <ListRow key={a.id} running title={`${a.agent}가 파일 ${a.files.length}개를 고치려 해요`} meta={`${a.roomTitle} · ${a.folder} · ${ago(a.createdAt)}`} onPress={() => router.push(`/approval/${encodeURIComponent(a.id)}`)} />
        ))}
        {waiting.length || phoneWaiting.length ? <SectionLabel>답을 기다려요</SectionLabel> : null}
        {waiting.map((w) => (
          <StatusRow key={w.kind + w.id} title={w.title} status={w.waitingFor ? `"${w.waitingFor}"` : '내 답을 기다려요'} statusColor={colors.warning} meta={ago(w.since)} onPress={() => (w.kind === 'room' && w.roomId && store.getRoom(w.roomId) ? router.push(`/room/${w.roomId}`) : router.push(`/session/${encodeURIComponent(w.id)}?live=1`))} />
        ))}
        {phoneWaiting.map((w) => (
          <StatusRow key={w.id} title={w.title} status={`"${w.q.slice(0, 60)}"`} statusColor={colors.warning} meta={ago(w.at)} onPress={() => router.push(`/room/${w.id}`)} />
        ))}
        {[...byRoom.entries()].map(([room, list]) => (
          <View key={room}>
            <SectionLabel>작업 보드 · {room}</SectionLabel>
            {list.map((t) => (
              <StatusRow key={t.id} title={t.title} status={t.failed ? '실패' : TASK[t.state][0]} statusColor={t.failed ? colors.danger : TASK[t.state][1]} meta={t.owner} onPress={() => store.getRoom(t.roomId) && router.push(`/room/${t.roomId}`)} />
            ))}
          </View>
        ))}
        {empty ? (
          <Empty title="AI가 나를 부르면 여기 모여요" text={macStatus.state === 'connected' ? '맥 세션의 답 기다림, 파일 고치기 허락, 작업 보드가 생기면 바로 보여요.' : '휴대폰 대화방에서 답을 기다리는 일은 맥 없이도 여기 보여요. 맥 세션의 답 기다림, 파일 고치기 허락, 작업 보드는 맥과 연결하면 함께 와요.'}>
            {macStatus.state === 'none' ? <Button label="맥과 연결" onPress={() => router.push('/mac-pair')} /> : null}
          </Empty>
        ) : null}
      </Body>
    </Screen>
  );
}
