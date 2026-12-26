// M06 내 차례: approvals first, then things waiting for me, then the task board.
import { Alert, View } from 'react-native';
import { router } from 'expo-router';
import { useApp, ago } from '../../../lib/app';
import { pendingAsks } from '../../../core/rooms';
import { Body, Button, Empty, Header, ComputersRow, ListRow, MacLinkRow, Screen, SectionLabel, StatusRow, T } from '../../../ui/components';
import { colors, type } from '../../../ui/theme';

const TASK: Record<string, [string, string]> = { todo: ['할 일', colors.textMuted], doing: ['하는 중', colors.success], waiting: ['내 확인 필요', colors.warning], done: ['끝남', colors.textMuted] };

export default function InboxScreen() {
  const { inbox, macStatus, store, answerer, sync, push } = useApp();
  // Rooms on this phone whose last word is an AI question to me (no Mac needed).
  const phoneWaiting = store
    .listRooms()
    .filter((r) => {
      const last = r.messages.at(-1);
      return last && last.author.type === 'agent' && !last.error && /[?？]\s*$/.test(last.content.trim());
    })
    .map((r) => ({ id: r.id, title: r.title, q: r.messages.at(-1)!.content.trim().split('\n').at(-1)!, at: r.updatedAt }));
  const roomAsks = pendingAsks(store.listRooms());
  const { approvals, waiting, tasks } = inbox;
  const offer = sync.signedIn && !push.state.on && !push.state.asked;
  const count = approvals.length + roomAsks.length + waiting.length + phoneWaiting.length;
  const empty = !count && !tasks.length;
  const byRoom = new Map<string, typeof tasks>();
  for (const t of tasks) byRoom.set(t.roomTitle, [...(byRoom.get(t.roomTitle) || []), t]);
  // Read it live from the paired Mac, else the copy that sync brought.
  const openWaiting = (w: (typeof waiting)[number]) => {
    if (w.kind === 'room') return w.roomId && store.getRoom(w.roomId) ? router.push(`/room/${w.roomId}`) : undefined;
    if (!w.pc) return router.push(`/session/${encodeURIComponent(w.id)}?live=1`);
    const copy = `r_${w.pc.id}__${w.id}`;
    if (store.sessions.get(copy)) router.push(`/session/${encodeURIComponent(copy)}`);
    else Alert.alert(w.title, `${w.pc.name}에서 ${w.waitingFor ? `"${w.waitingFor}"라고 물었어요.` : '내 답을 기다려요.'} 답은 ${w.pc.name}에서 할 수 있어요.`);
  };
  return (
    <Screen>
      <Header title="내 차례" sub={count ? `AI가 나를 기다리는 일 ${count}개` : '지금 기다리는 일이 없어요'} />
      <Body style={{ gap: 4 }}>
        {answerer.computers().length && macStatus.state !== 'connected' ? <ComputersRow all={answerer.computers()} live={sync.linkState() === 'connected'} /> : <MacLinkRow state={macStatus.state} onConnect={() => router.push('/mac-pair')} />}
        {approvals.length || roomAsks.length ? <SectionLabel>허락이 필요해요</SectionLabel> : null}
        {roomAsks.map((a) => (
          <ListRow key={a.id} running title={a.text} meta={`${a.title} · ${ago(a.at)}`} onPress={() => router.push(`/room/${a.roomId}`)} />
        ))}
        {approvals.map((a) => (
          <ListRow key={a.id} running title={`${a.agent}가 파일 ${a.files.length}개를 고치려 해요`} meta={[a.roomTitle, a.pc.name, a.pc.online ? ago(a.createdAt) : '꺼져 있음'].filter(Boolean).join(' · ')} metaColor={a.pc.online ? undefined : colors.textMuted} onPress={() => router.push(`/approval/${encodeURIComponent(a.id)}`)} />
        ))}
        {waiting.length || phoneWaiting.length ? <SectionLabel>답을 기다려요</SectionLabel> : null}
        {waiting.map((w) => (
          <StatusRow key={w.kind + w.id} title={w.title} status={w.waitingFor ? `"${w.waitingFor}"` : '내 답을 기다려요'} statusColor={colors.warning} meta={[w.pc?.name, ago(w.since)].filter(Boolean).join(' · ')} onPress={() => openWaiting(w)} />
        ))}
        {phoneWaiting.map((w) => (
          <StatusRow key={w.id} title={w.title} status={`"${w.q.slice(0, 60)}"`} statusColor={colors.warning} meta={ago(w.at)} onPress={() => router.push(`/room/${w.id}`)} />
        ))}
        {offer ? (
          <View style={{ gap: 8, paddingVertical: 20 }}>
            <T style={type.bodyStrong}>앱을 꺼 둬도 승인할 일을 알려 드릴까요?</T>
            <T style={type.caption}>알림에는 대화 내용이 보이지 않아요.</T>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Button label="알림 켜기" onPress={() => push.turnOn().catch(() => {})} />
              <Button label="나중에" kind="ghost" onPress={() => push.later()} />
            </View>
          </View>
        ) : null}
        {[...byRoom.entries()].map(([room, list]) => (
          <View key={room}>
            <SectionLabel>작업 보드 · {room}</SectionLabel>
            {list.map((t) => (
              <StatusRow key={t.id} title={t.title} status={t.failed ? '실패' : TASK[t.state][0]} statusColor={t.failed ? colors.danger : TASK[t.state][1]} meta={t.owner} onPress={() => store.getRoom(t.roomId) && router.push(`/room/${t.roomId}`)} />
            ))}
          </View>
        ))}
        {empty ? (
          <Empty title="AI가 나를 부르면 여기 모여요" text={macStatus.state === 'connected' || answerer.computers().length ? '컴퓨터 세션의 답 기다림, 파일 고치기 허락, 작업 보드가 생기면 바로 보여요.' : '휴대폰 대화방에서 답을 기다리는 일은 맥 없이도 여기 보여요. 맥 세션의 답 기다림, 파일 고치기 허락, 작업 보드는 맥과 연결하면 함께 와요.'}>
            {macStatus.state === 'none' && !answerer.computers().length ? <Button label="맥과 연결" onPress={() => router.push('/mac-pair')} /> : null}
          </Empty>
        ) : null}
      </Body>
    </Screen>
  );
}
