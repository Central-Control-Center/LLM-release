// M07 설정: AI 연결 · 동기화 · 맥 · (정보)
import { router } from 'expo-router';
import { Alert } from 'react-native';
import Constants from 'expo-constants';
import { useApp, ago } from '../../../lib/app';
import { PROVIDERS } from '../../../core/providers';
import { Body, Header, ListRow, Screen, SectionLabel, ToggleRow, T } from '../../../ui/components';
import { colors, type } from '../../../ui/theme';

export default function SettingsScreen() {
  const { store, sync, macStatus, unpair } = useApp();
  const s = store.getSettings();
  const info = sync.info();
  return (
    <Screen>
      <Header title="설정" sub="이 휴대폰에만 적용돼요" />
      <Body style={{ gap: 2 }}>
        <SectionLabel>AI 연결</SectionLabel>
        {Object.values(PROVIDERS)
          .filter((p) => s[p.keyName])
          .map((p) => (
            <ListRow key={p.id} title={p.label} meta={`연결됨 · ${p.free ? '무료' : '유료 키'} · 키는 휴대폰 보안 저장소`} onPress={() => router.push(`/connect-ai?provider=${p.id}`)} />
          ))}
        <ListRow title="AI 추가" meta="Gemini · Groq · OpenRouter 무료 키, Claude · OpenAI 키" metaColor={colors.accentText} onPress={() => router.push('/connect-ai')} />

        <SectionLabel>동기화</SectionLabel>
        {info.signedIn ? (
          <>
            <ListRow
              title="동기화 계정"
              meta={`${info.username} · ${info.lastError ? info.lastError : info.syncing ? '맞추는 중' : info.lastSyncAt ? `${ago(info.lastSyncAt)} 맞춤` : '대기 중'} · 종단간 암호화`}
              metaColor={info.lastError ? colors.danger : undefined}
              onPress={() =>
                Alert.alert('동기화 계정', `${info.server}\n이 휴대폰: ${info.deviceName}`, [
                  { text: '지금 맞추기', onPress: () => sync.syncNow().catch(() => {}) },
                  { text: '로그아웃', style: 'destructive', onPress: () => sync.logOut() },
                  { text: '닫기', style: 'cancel' },
                ])
              }
            />
            <ToggleRow title="API 키도 동기화" meta={sync.options.secrets ? '켜짐 · 다른 기기와 키를 암호화해서 나눠요' : '꺼짐 · 이 휴대폰에서만 써요'} value={!!sync.options.secrets} onChange={(v) => sync.setOptions({ secrets: v })} />
          </>
        ) : (
          <ListRow title="동기화 계정" meta="로그인하면 맥과 같은 대화방 · 기록을 봐요" metaColor={colors.accentText} onPress={() => router.push('/sync-login')} />
        )}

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

        <T style={[type.caption, { marginTop: 24 }]}>LLM Control Center {Constants.expoConfig?.version}</T>
      </Body>
    </Screen>
  );
}
