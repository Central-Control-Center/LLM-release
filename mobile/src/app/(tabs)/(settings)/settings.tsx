// M07 설정: AI 연결 · 스킬 · 지침 · 동기화 · 맥 · (정보)
import { router } from 'expo-router';
import { Alert } from 'react-native';
import Constants from 'expo-constants';
import { useApp, ago } from '../../../lib/app';
import { PROVIDERS } from '../../../core/providers';
import { pcLine, shortPc } from '../../../core/answer';
import { parseAiInstructions, ruleLines } from '../../../core/rooms';
import { Body, Header, ListRow, Screen, SectionLabel, ToggleRow, T } from '../../../ui/components';
import { colors, type } from '../../../ui/theme';

export default function SettingsScreen() {
  const { store, sync, macStatus, unpair, skills, answerer, push } = useApp();
  const pc = answerer.computers()[0];
  const line = pc && pcLine(pc);
  const offered = sync.offeredKeys().length;
  const skillList = skills.list();
  const s = store.getSettings();
  const info = sync.info();
  return (
    <Screen>
      <Header title="설정" sub="키와 스킬은 이 휴대폰에만 저장돼요" />
      <Body style={{ gap: 2 }}>
        <SectionLabel>AI 연결</SectionLabel>
        <ListRow title="AI 상태" meta={pc ? `${shortPc(pc.name)} ${line!.text}` : '어떤 AI가 어디서 답하는지 봐요'} metaColor={pc?.online ? (line!.ok ? colors.success : colors.warning) : undefined} onPress={() => router.push('/ai-status')} />
        {Object.values(PROVIDERS)
          .filter((p) => s[p.keyName])
          .map((p) => (
            <ListRow key={p.id} title={p.label} meta={`연결됨 · ${p.free ? '무료' : '유료 키'} · 키는 휴대폰 보안 저장소`} onPress={() => router.push(`/connect-ai?provider=${p.id}`)} />
          ))}
        <ListRow title="AI 추가" meta="Gemini · Groq · OpenRouter 무료 키, Claude · OpenAI 키" metaColor={colors.accentText} onPress={() => router.push('/connect-ai')} />

        <SectionLabel>스킬</SectionLabel>
        <ListRow
          title="스킬 보관함"
          meta={skillList.length ? `${skillList.filter((x) => x.state === 'on').length}개 켜짐 · 키로 연결한 AI에게 줘요` : 'AI에게 줄 지침 묶음 · GitHub나 추천 묶음에서 가져와요'}
          metaColor={skillList.length ? undefined : colors.accentText}
          onPress={() => router.push('/skills')}
        />

        <SectionLabel>지침</SectionLabel>
        <ListRow
          title="지침"
          meta={instructionsMeta(s)}
          metaColor={s.INSTRUCTIONS || s.AI_INSTRUCTIONS ? undefined : colors.accentText}
          onPress={() => router.push('/instructions')}
        />

        <SectionLabel>동기화</SectionLabel>
        {info.signedIn ? (
          <>
            <ListRow
              title="동기화 계정"
              meta={`${info.username} · ${info.lastError ? info.lastError : info.syncing ? '맞추는 중' : info.lastSyncAt ? `${ago(info.lastSyncAt)} 맞춤` : '대기 중'} · 종단간 암호화`}
              metaColor={info.lastError ? colors.danger : undefined}
              onPress={() =>
                Alert.alert('동기화 계정', `${info.ownServer ? `직접 띄운 서버 ${info.server}\n` : ''}이 휴대폰: ${info.deviceName}`, [
                  info.expired ? { text: '다시 로그인', onPress: () => router.push('/sync-login') } : { text: '지금 맞추기', onPress: () => sync.syncNow().catch(() => {}) },
                  { text: '로그아웃', style: 'destructive', onPress: () => sync.logOut() },
                  { text: '닫기', style: 'cancel' },
                ])
              }
            />
            {offered ? <ListRow title="컴퓨터에서 보낸 키 받기" meta={`AI ${offered}개 · 받으면 컴퓨터가 꺼져 있어도 답해요`} metaColor={colors.accentText} onPress={() => router.push('/sync-keys')} /> : null}
            <ToggleRow title="API 키 받기" meta={sync.options.secrets ? '켜짐 · 컴퓨터에서 키를 바꾸면 여기도 바뀌어요' : '꺼짐 · 이 휴대폰에 넣은 키만 써요'} value={!!sync.options.secrets} onChange={(v) => sync.setOptions({ secrets: v })} />
          </>
        ) : (
          <ListRow title="동기화 계정" meta="로그인하면 컴퓨터와 같은 대화방 · 기록을 보고, 구독 AI도 답해요" metaColor={colors.accentText} onPress={() => router.push('/sync-login')} />
        )}

        <SectionLabel>알림</SectionLabel>
        <ListRow
          title="알림"
          meta={push.state.blocked && push.state.on ? '휴대폰 설정에서 꺼져 있어요' : push.state.on ? '켜짐 · 앱을 꺼 둬도 와요' : '꺼짐 · 승인할 일이 생기면 알려 드려요'}
          metaColor={push.state.on ? (push.state.blocked ? colors.warning : undefined) : colors.accentText}
          onPress={() => router.push('/notifications')}
        />

        <SectionLabel>맥</SectionLabel>
        {macStatus.state === 'none' ? (
          <ListRow title="맥 연결" meta="연결 안 됨 · 같은 Wi-Fi나 Tailscale에서 연결" metaColor={colors.accentText} onPress={() => router.push('/mac-pair')} />
        ) : (
          <ListRow
            title={macStatus.name || '맥'}
            meta={macStatus.state === 'connected' ? '연결됨 · 세션 · 내 차례 · 허락 요청' : '지금 닿지 않아요 · 맥이 켜지면 다시 이어져요'}
            onPress={() => Alert.alert('맥 연결 끊기', '이 휴대폰에서 맥 연결을 지울까요? 다시 연결하려면 맥의 새 번호가 필요해요.', [{ text: '취소', style: 'cancel' }, { text: '끊기', style: 'destructive', onPress: unpair }])}
          />
        )}
        {macStatus.state !== 'none' ? <ListRow title="Mac의 Claude 로그인" meta="공식 로그인 링크를 휴대폰에서 열고 코드를 Mac으로 보내요" metaColor={colors.accentText} onPress={() => router.push('/mac-claude')} /> : null}

        <T style={[type.caption, { marginTop: 24 }]}>LLM Control Center {Constants.expoConfig?.version}</T>
      </Body>
    </Screen>
  );
}

// "내 기본 지침 3줄 · AI 2명" or a nudge when nothing is saved yet.
function instructionsMeta(s: { INSTRUCTIONS?: string; AI_INSTRUCTIONS?: string }) {
  const mine = ruleLines(s.INSTRUCTIONS).length;
  const ais = Object.keys(parseAiInstructions(s.AI_INSTRUCTIONS)).length;
  const parts = [mine ? `내 기본 지침 ${mine}줄` : '', ais ? `AI ${ais}명` : ''].filter(Boolean);
  return parts.length ? parts.join(' · ') : '모든 방의 AI에게 같이 줄 지침 · 방마다 뺄 수 있어요';
}
