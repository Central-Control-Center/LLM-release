// M11-1 설정 · 지침 · AI 한 명 (Figma v0.3.0): that AI's 기본 지침 in every room, and what it gets.
import { useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { goBack } from '../../ui/nav';
import { useApp } from '../../lib/app';
import { AI_INSTRUCTIONS_MAX, parseAiInstructions, ruleLines, withAiInstruction } from '../../core/rooms';
import { Body, Button, Field, Header, Screen, SectionLabel, T } from '../../ui/components';
import { OrderStep } from '../../ui/instructions';
import { colors, type } from '../../ui/theme';

export default function AiInstruction() {
  const { name = '' } = useLocalSearchParams<{ name: string }>();
  const { store } = useApp();
  const s = store.getSettings();
  const map = parseAiInstructions(s.AI_INSTRUCTIONS);
  const had = map[Object.keys(map).find((k) => k.toLowerCase() === name.toLowerCase()) || ''] || '';
  const [text, setText] = useState(had);
  const mine = ruleLines(s.INSTRUCTIONS).length;
  const own = ruleLines(text).length;

  const save = async (value: string) => {
    await store.saveSettings({ AI_INSTRUCTIONS: withAiInstruction(store.getSettings().AI_INSTRUCTIONS, name, value) });
    goBack('/instructions');
  };

  return (
    <Screen edges={['bottom']}>
      <Header title={name} sub={`모든 방에서 ${name}에게만`} />
      <Body style={{ gap: 6 }}>
        <SectionLabel>{`${name} 기본 지침`}</SectionLabel>
        <T style={type.caption}>한 줄에 하나씩. 이 AI의 말투, 일하는 방식, 꼭 지킬 것을 적어요.</T>
        <Field value={text} onChangeText={(t) => setText(t.slice(0, AI_INSTRUCTIONS_MAX))} multiline style={{ minHeight: 112, textAlignVertical: 'top' }} />
        <T style={type.caption}>{`${own}줄 · ${text.length.toLocaleString()} / 800자`}</T>

        <SectionLabel>{`${name}에게 가는 지침`}</SectionLabel>
        <OrderStep n="1" title="기본 안내와 보안 규칙" note="항상" />
        <OrderStep n="3" title="내 기본 지침" note={mine ? `${mine}줄` : '없음'} />
        <OrderStep n="4" title={`${name} 기본 지침`} note={own ? `${own}줄 · 지금 고치는 중` : '지금 고치는 중'} highlight />
        <OrderStep n="6" title="방 규칙 · 진행 지침" note="방마다 달라요" />

        <Button label="저장" size="lg" onPress={() => save(text)} style={{ marginTop: 16 }} />
        {had ? <Button label="지침 지우기" kind="ghost" onPress={() => save('')} style={{ alignSelf: 'flex-start' }} /> : null}
        <T style={[type.caption, { color: colors.textMuted }]}>방 규칙과 겹치면 방 규칙을 따라요.</T>
      </Body>
    </Screen>
  );
}
