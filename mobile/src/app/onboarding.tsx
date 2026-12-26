// M01 시작: phone-only first.
import { useState } from 'react';
import { router } from 'expo-router';
import { View } from 'react-native';
import { useApp } from '../lib/app';
import { Body, Button, RadioRow, Screen, T } from '../ui/components';
import { colors, type, HEADER_TOP } from '../ui/theme';

const OPTIONS = [
  { id: 'ai', title: '무료 AI로 시작', text: 'Gemini · Groq · OpenRouter 무료 키로 바로 써요', to: '/connect-ai?first=1' },
  { id: 'sync', title: '동기화 계정으로 로그인', text: '컴퓨터에서 쓰던 대화방과 기록을 가져와요', to: '/sync-login?first=1' },
  { id: 'mac', title: '맥과 연결', text: '같은 Wi-Fi에서 세션 모음과 작업 모드까지', to: '/mac-pair?first=1' },
] as const;

export default function Onboarding() {
  const { setOnboarded } = useApp();
  const [pick, setPick] = useState<(typeof OPTIONS)[number]['id']>('ai');
  return (
    <Screen edges={['top', 'bottom']}>
      <Body scroll={false} style={{ paddingTop: HEADER_TOP, gap: 16 }}>
        <T style={type.label}>LLM Control Center</T>
        <T style={type.title}>{'휴대폰만으로\n여러 AI와 대화해요'}</T>
        <T style={[type.body, { color: colors.textMuted }]}>맥이 없어도 돼요. 무료 AI 키 하나면 바로 대화방을 만들 수 있어요.</T>
        <View style={{ marginTop: 12 }}>
          {OPTIONS.map((o) => (
            <RadioRow key={o.id} title={o.title} description={o.text} selected={pick === o.id} onPress={() => setPick(o.id)} />
          ))}
        </View>
        <View style={{ flex: 1 }} />
        <T style={type.caption}>키와 대화는 이 휴대폰에만 저장돼요. 동기화를 켜면 암호화한 뒤에만 보내요.</T>
        <Button
          label="다음"
          size="lg"
          onPress={async () => {
            await setOnboarded(true);
            router.replace('/');
            router.push(OPTIONS.find((o) => o.id === pick)!.to as any);
          }}
        />
      </Body>
    </Screen>
  );
}
