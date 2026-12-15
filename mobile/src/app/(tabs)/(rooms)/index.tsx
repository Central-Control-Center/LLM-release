// M02 대화방 목록
import { router } from 'expo-router';
import { useApp, ago } from '../../../lib/app';
import { connectedProviders } from '../../../core/providers';
import { Body, Button, Empty, Header, ListRow, MacLinkRow, Screen } from '../../../ui/components';

const MODE: Record<string, string> = { lead: '팀장 모드', compare: '답 비교', debate: '토론' };

export default function Rooms() {
  const { store, macStatus, typing } = useApp();
  const rooms = store.listRooms();
  const ais = connectedProviders(store.getSettings());
  const sub = ais.length ? `AI ${ais.length}개 연결됨 · ${ais.map((p) => p.label.replace(' API', '')).join(' · ')}` : '아직 연결된 AI가 없어요';
  return (
    <Screen>
      <Header title="대화방" sub={sub} action="plus" actionLabel="새 대화방" onAction={() => router.push('/new-room')} />
      <Body style={{ gap: 4 }}>
        <MacLinkRow state={macStatus.state} onConnect={() => router.push('/mac-pair')} />
        {!ais.length ? (
          <Empty title="먼저 AI를 하나 연결해요" text="Gemini · Groq · OpenRouter 무료 키 하나면 휴대폰만으로 대화방을 만들 수 있어요.">
            <Button label="AI 연결" onPress={() => router.push('/connect-ai')} />
          </Empty>
        ) : !rooms.length ? (
          <Empty title="아직 대화방이 없어요" text="오른쪽 위 + 로 첫 대화방을 만들어 보세요. 동기화 계정이 있다면 로그인하면 맥에서 쓰던 대화방이 여기 나타나요.">
            <Button label="새 대화방" onPress={() => router.push('/new-room')} />
            <Button label="동기화 로그인" kind="ghost" onPress={() => router.push('/sync-login')} />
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
                meta={who ? `${who}가 답하는 중` : [MODE[r.mode] || '', names, ago(r.updatedAt)].filter(Boolean).join(' · ')}
                onPress={() => router.push(`/room/${r.id}`)}
              />
            );
          })
        )}
      </Body>
    </Screen>
  );
}
