// M24-1 검토를 맡길 AI 고르기: a sheet over the room.
import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Participant } from '../core/types';
import { Avatar, Button, Field, T } from './components';
import { colors, radius, type } from './theme';

export function ReviewPick({ ais, roleOf, onClose, onSend }: { ais: Participant[]; roleOf: (p: Participant) => string; onClose: () => void; onSend: (ids: string[], focus: string) => void }) {
  // Start with the room's reviewer when it has one, so one tap is enough.
  const first = ais.find((p) => p.role === 'reviewer') || (ais.length === 1 ? ais[0] : undefined);
  const [picked, setPicked] = useState<string[]>(first ? [first.id] : []);
  const [focus, setFocus] = useState('');
  const { bottom } = useSafeAreaInsets();
  return (
    <Modal transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Pressable style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, backgroundColor: 'rgba(0,0,0,0.6)' }} onPress={onClose} accessibilityLabel="닫기" />
        <View accessibilityViewIsModal style={{ margin: 8, marginBottom: Math.max(8, bottom), padding: 20, paddingTop: 14, gap: 12, maxHeight: '80%', backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border }}>
          <T style={type.label}>누구에게 검토를 맡길까요? 여러 명도 돼요</T>
          <ScrollView style={{ flexGrow: 0, marginHorizontal: -12 }} keyboardShouldPersistTaps="handled">
            {ais.map((p) => {
              const on = picked.includes(p.id);
              return (
                <Pressable
                  key={p.id}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on }}
                  onPress={() => setPicked(on ? picked.filter((x) => x !== p.id) : [...picked, p.id])}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, paddingVertical: 8, borderRadius: radius.sm, backgroundColor: on ? colors.surface2 : 'transparent' }}
                >
                  <Avatar name={p.name} />
                  <T style={type.bodyStrong}>{p.name}</T>
                  <T style={[type.caption, { flex: 1 }]} numberOfLines={1}>{`${p.llm || p.name} · ${roleOf(p)}`}</T>
                  {on ? <T style={type.caption}>고름</T> : null}
                </Pressable>
              );
            })}
          </ScrollView>
          <Field label="특히 볼 부분 (안 적어도 돼요)" placeholder="예: 요금이 토요일 기준인지" value={focus} onChangeText={setFocus} maxLength={300} style={{ backgroundColor: colors.bg, borderColor: colors.border }} focusBorder={false} />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button label="검토 요청" disabled={!picked.length} onPress={() => onSend(picked, focus)} />
            <Button label="취소" kind="ghost" onPress={onClose} />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
