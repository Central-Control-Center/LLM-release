// M05 세션: live from the Mac when connected, otherwise the last synced copies.
import { router } from 'expo-router';
import { useApp, ago } from '../../../lib/app';
import { Body, Button, Empty, Header, MacLinkRow, Screen, StatusRow, T } from '../../../ui/components';
import { colors, type } from '../../../ui/theme';

const SOURCE: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini CLI', copilot: 'Copilot', opencode: 'OpenCode', pi: 'pi', chatgpt: 'ChatGPT', 'claude-ai': 'Claude.ai' };
const label = (s: string) => SOURCE[s] || s;

export default function Sessions() {
  const { macStatus, macSessions, store, sync, refreshMac } = useApp();
  const live = macStatus.state === 'connected' && macSessions;
  const synced = store.listSessions();
  const sub = live ? `${macStatus.name || '맥'}에서 열린 AI 세션 · 실시간` : synced.length ? '마지막으로 동기화한 기록' : '맥에서 쓰는 AI 세션을 모아 봐요';
  return (
    <Screen>
      <Header title="세션" sub={sub} action={macStatus.state !== 'none' ? 'refresh' : undefined} actionLabel="새로 고침" onAction={refreshMac} />
      <Body style={{ gap: 4 }}>
        <MacLinkRow state={macStatus.state} onConnect={() => router.push('/mac-pair')} detail={macStatus.state === 'offline' && sync.status.lastSyncAt ? `${ago(sync.status.lastSyncAt)} 기록까지 보여요` : undefined} />
        {live ? (
          <>
            {macSessions!.map((s) => {
              const st = s.status;
              const color = st === 'waiting' ? colors.warning : st === 'working' ? colors.success : colors.textMuted;
              const text = st === 'waiting' ? (s.waitingFor ? `"${s.waitingFor}"` : '내 답을 기다려요') : st === 'working' ? '작업 중' : st === 'done' ? '끝남' : '기록';
              return <StatusRow key={s.id} title={s.title} status={text} statusColor={color} meta={[label(s.source), s.project, ago(s.lastActivityAt || s.updatedAt)].filter(Boolean).join(' · ')} onPress={() => router.push(`/session/${encodeURIComponent(s.id)}?live=1`)} />;
            })}
            <T style={[type.caption, { marginTop: 8 }]}>세션을 누르면 대화를 읽을 수 있어요. 답하기와 원래 도구에서 열기는 맥에서 해요.</T>
          </>
        ) : synced.length ? (
          <>
            {synced.map((s) => (
              <StatusRow key={s.id} title={s.title} status={`${s.messageCount ?? s.messages.length}개 메시지`} statusColor={colors.textMuted} meta={[label(s.source), s.device, ago(s.updatedAt)].filter(Boolean).join(' · ')} onPress={() => router.push(`/session/${encodeURIComponent(s.id)}`)} />
            ))}
            <T style={[type.caption, { marginTop: 8 }]}>지금 상태는 맥과 연결돼야 알 수 있어요. 기록은 읽을 수 있어요.</T>
          </>
        ) : (
          <Empty title="맥과 연결하면 세션이 여기 보여요" text="Claude Code, Codex, Gemini CLI처럼 맥에서 도는 AI가 지금 일하는지, 내 답을 기다리는지 휴대폰에서 바로 알 수 있어요.">
            <Button label="맥과 연결" onPress={() => router.push('/mac-pair')} />
            {!sync.signedIn ? <Button label="동기화 로그인" kind="ghost" onPress={() => router.push('/sync-login')} /> : null}
          </Empty>
        )}
      </Body>
    </Screen>
  );
}
