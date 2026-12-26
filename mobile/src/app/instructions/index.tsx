// M11 설정 · 지침 (Figma v0.3.0): 내 기본 지침 for every AI in every room, and each AI's own
// 기본 지침. Shared settings, so a signed-in phone and Mac use the same text.
import { useCallback, useState } from 'react';
import { Pressable, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useApp } from '../../lib/app';
import { cleanRules, INSTRUCTIONS_MAX, ruleLines } from '../../core/rooms';
import { Body, Button, Field, Header, InstructionRow, Screen, SectionLabel, T } from '../../ui/components';
import { instructionAis } from '../../ui/instructions';
import { colors, type } from '../../ui/theme';

export default function Instructions() {
  const { store } = useApp();
  const [global, setGlobal] = useState(store.getSettings().INSTRUCTIONS || '');
  const [ais, setAis] = useState(() => instructionAis(store));
  const [saved, setSaved] = useState('');
  // Coming back from one AI's screen: show what was saved there.
  useFocusEffect(useCallback(() => setAis(instructionAis(store)), [store]));
  const lines = ruleLines(global).length;

  const save = async () => {
    await store.saveSettings({ INSTRUCTIONS: cleanRules(global, INSTRUCTIONS_MAX) });
    setSaved('저장했어요. 다음 답부터 모든 방의 AI가 따라요.');
  };

  return (
    <Screen edges={['bottom']}>
      <Header title="지침" sub="모든 방에 같이 가는 지침" />
      <Body style={{ gap: 6 }}>
        <SectionLabel>내 기본 지침 · 모든 방, 모든 AI</SectionLabel>
        <Field
          value={global}
          onChangeText={(t) => (setGlobal(t.slice(0, INSTRUCTIONS_MAX)), setSaved(''))}
          multiline
          placeholder={'예) 답은 한국어로, 결론부터 써요\n예) 모르면 모른다고 말해요'}
          style={{ minHeight: 112, textAlignVertical: 'top' }}
        />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <T style={[type.caption, { flex: 1 }]}>{`${lines}줄 · ${global.length.toLocaleString()} / 1,000자 · 동기화하면 맥과 같아요`}</T>
          <Button label="저장" kind="secondary" onPress={save} />
        </View>
        {saved ? <T style={[type.caption, { color: colors.success }]}>{saved}</T> : null}

        <SectionLabel>AI별 기본 지침 · 그 AI에게만</SectionLabel>
        {ais.length ? (
          ais.map((a) => (
            <InstructionRow
              key={a.name}
              title={a.name}
              set={!!a.text}
              desc={a.text ? ruleLines(a.text)[0] : '아직 없어요'}
              meta={a.text ? `${ruleLines(a.text).length}줄` : '추가'}
              onPress={() => router.push({ pathname: '/instructions/ai', params: { name: a.name } })}
            />
          ))
        ) : (
          <T style={type.caption}>연결한 AI가 아직 없어요. 설정 › AI 추가에서 키를 넣으면 여기 보여요.</T>
        )}

        <Pressable
          onPress={() => router.push('/instructions/order')}
          style={({ pressed }) => [{ flexDirection: 'row', paddingVertical: 12, marginTop: 12, borderTopWidth: 1, borderBottomWidth: 1, borderColor: colors.border }, pressed && { backgroundColor: colors.surface }]}
        >
          <T style={[type.bodyStrong, { flex: 1 }]}>AI가 받는 순서와 겹칠 때</T>
          <T style={[type.body, { color: colors.accentText }]}>보기 ›</T>
        </Pressable>
        <T style={type.caption}>{'겹치면 방 규칙이 이겨요. 방마다 내 기본 지침을\n끄거나 몇 줄만 뺄 수 있어요.'}</T>
      </Body>
    </Screen>
  );
}
