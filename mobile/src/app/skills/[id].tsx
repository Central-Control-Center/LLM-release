// M10-2 스킬 상세 · 누구에게 줄지 (Figma v0.3.0). On the phone the only AIs that run
// here are key AIs, so it is one switch. Scripts: read first, then "확인했어요".
import { useState } from 'react';
import { Alert, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useApp } from '../../lib/app';
import { toSkillMd } from '../../core/skills';
import { Body, Button, ErrorLine, Field, Header, Screen, SectionLabel, T, ToggleRow } from '../../ui/components';
import { colors, radius, type } from '../../ui/theme';

export default function SkillDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { skills } = useApp();
  const s = skills.get(id);
  const [editing, setEditing] = useState(false);
  const [body, setBody] = useState(s?.body || '');
  const [error, setError] = useState('');
  if (!s) return null;
  const act = async (fn: () => Promise<unknown>) => {
    setError('');
    try {
      await fn();
    } catch (e: any) {
      setError(e.message);
    }
  };
  return (
    <Screen edges={['bottom']}>
      <Header title={s.name} sub={`${s.description} · ${s.source.kind === 'github' ? s.source.ref : s.source.ref || '직접 씀'}`} />
      <Body style={{ gap: 4 }}>
        <SectionLabel>누구에게 줄까요</SectionLabel>
        <ToggleRow title="키로 연결한 AI (Gemini, Groq…)" value={s.state === 'on'} disabled={s.state === 'check'} onChange={(v) => act(() => skills.update(s.id, { on: v }))} />
        {s.state === 'check' ? (
          <View style={{ gap: 8 }}>
            <T style={[type.caption, { color: colors.warning }]}>스크립트가 든 스킬이에요. 휴대폰은 스크립트를 실행하지 않지만, 지침을 먼저 읽어 보고 켜 주세요.</T>
            <Button label="읽어 봤어요" kind="secondary" style={{ alignSelf: 'flex-start' }} onPress={() => act(() => skills.update(s.id, { reviewed: true }))} />
          </View>
        ) : null}
        <T style={type.caption}>켜 두면 질문에 이름과 설명만 붙고, AI가 원할 때 본문을 보내요. 대화방마다 따로 끄려면 대화방 › AI와 팀 › 이 방에서 쓸 스킬.</T>
        <SectionLabel>지침 · SKILL.md</SectionLabel>
        {editing ? (
          <Field value={body} onChangeText={setBody} multiline style={{ minHeight: 220, textAlignVertical: 'top' }} />
        ) : (
          <View style={{ backgroundColor: colors.surface, borderRadius: radius.md, padding: 12 }}>
            <T selectable style={[type.caption, { color: colors.textMuted }]} numberOfLines={24}>
              {toSkillMd(s)}
            </T>
          </View>
        )}
        {error ? <ErrorLine text={error} /> : null}
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
          {editing ? (
            <Button label="저장" onPress={() => act(async () => (await skills.update(s.id, { body }), setEditing(false)))} />
          ) : (
            <Button label="지침 고치기" kind="secondary" onPress={() => (setBody(s.body), setEditing(true))} />
          )}
          <Button
            label="보관함에서 지우기"
            kind="danger"
            onPress={() =>
              Alert.alert('스킬 지우기', `"${s.name}"을 이 휴대폰 보관함에서 지울까요?`, [
                { text: '취소', style: 'cancel' },
                { text: '지우기', style: 'destructive', onPress: async () => (await skills.remove(s.id), router.back()) },
              ])
            }
          />
        </View>
      </Body>
    </Screen>
  );
}
