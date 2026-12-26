// M02 대화방 목록
import { router } from 'expo-router';
import { pcLine, shortPc } from '../../../core/answer';
import { subjOf } from '../../../core/korean';
import { useApp, ago } from '../../../lib/app';
import { connectedProviders } from '../../../core/providers';
import { Body, Button, ComputersRow, Empty, Header, ListRow, MacLinkRow, Screen } from '../../../ui/components';
import { colors } from '../../../ui/theme';

const MODE: Record<string, string> = { lead: '진행 담당 모드', compare: '답 비교', debate: '토론' };

export default function Rooms() {
  const { store, macStatus, typing, answerer, sync } = useApp();
  const rooms = store.listRooms();
  const pc = answerer.computers()[0]; // a subscription on a computer is enough, without any key here
  const me = sync.info();
  const signedOut = me.signedIn && me.expired;
  const ais = connectedProviders(store.getSettings());
  const sub = ais.length ? `AI ${ais.length}개 연결됨 · ${ais.map((p) => p.label.replace(' API', '')).join(' · ')}` : pc ? `${shortPc(pc.name)} ${pcLine(pc).text}${pc.online ? '' : ' · 켜지면 이어서 답해요'}` : '아직 연결된 AI가 없어요';
  return (
    <Screen>
      <Header title="대화방" sub={sub} action="plus" actionLabel="새 대화방" onAction={() => router.push('/new-room')} />
      <Body style={{ gap: 4 }}>
        {pc && macStatus.state !== 'connected' ? <ComputersRow all={answerer.computers()} live={sync.linkState() === 'connected'} /> : <MacLinkRow state={macStatus.state} onConnect={() => router.push('/mac-pair')} />}
        {signedOut ? <ListRow title="동기화 로그인이 끊겼어요" meta="눌러서 다시 로그인하면 이어서 맞춰요" metaColor={colors.warning} onPress={() => router.push('/sync-login')} /> : null}
        {!rooms.length && !ais.length && !pc ? (
          <Empty title="먼저 AI를 하나 연결해요" text="Gemini · Groq · OpenRouter 무료 키 하나면 휴대폰만으로 대화방을 만들 수 있어요. 컴퓨터에서 쓰고 있다면 같은 아이디로 로그인해도 돼요.">
            <Button label="AI 연결" onPress={() => router.push('/connect-ai')} />
            {sync.signedIn ? null : <Button label="동기화 로그인" kind="ghost" onPress={() => router.push('/sync-login')} />}
          </Empty>
        ) : !rooms.length ? (
          <Empty title="아직 대화방이 없어요" text="오른쪽 위 + 로 첫 대화방을 만들어 보세요. 동기화 계정이 있다면 로그인하면 컴퓨터에서 쓰던 대화방이 여기 나타나요.">
            <Button label="새 대화방" onPress={() => router.push('/new-room')} />
            {sync.signedIn ? null : <Button label="동기화 로그인" kind="ghost" onPress={() => router.push('/sync-login')} />}
          </Empty>
        ) : (
          rooms.map((r) => {
            const who = typing[r.id];
            const names = r.participants.filter((p) => p.enabled).map((p) => p.name).slice(0, 3).join(' · ');
            return (
              <ListRow
                key={r.id}
                title={r.title}
                running={!!who}
                meta={who ? `${subjOf(who.name)} ${who.where ? `${who.where} 쓰는 중` : '답하는 중'}` : [MODE[r.mode] || '', names, ago(r.updatedAt)].filter(Boolean).join(' · ')}
                onPress={() => router.push(`/room/${r.id}`)}
              />
            );
          })
        )}
      </Body>
    </Screen>
  );
}
