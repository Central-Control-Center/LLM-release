// M03 대화방
import { useEffect, useRef, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useApp } from '../../../lib/app';
import { macOnlyIn, newId, phoneWorkers } from '../../../core/rooms';
import { Body, Button, Composer, Header, MacLinkRow, MessageView, Screen, T } from '../../../ui/components';
import { colors, type } from '../../../ui/theme';

const MODE: Record<string, string> = { lead: '팀장', compare: '답 비교', debate: '토론' };

export default function RoomScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { store, runner, typing, macStatus } = useApp();
  const room = store.getRoom(id);
  const scroll = useRef<any>(null);
  const [images, setImages] = useState<{ id: string; mime: string }[]>([]);
  const [error, setError] = useState('');
  const headerHeight = useHeaderHeight();
  const count = room?.messages.length || 0;
  useEffect(() => {
    setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
  }, [count, typing[id]]);

  if (!room) {
    return (
      <Screen>
        <Header title="대화방이 없어요" sub="다른 기기에서 지웠을 수 있어요" />
      </Screen>
    );
  }
  const lead = room.participants.find((p) => p.id === room.leadId) || room.participants[0];
  const macOnly = macOnlyIn(room);
  const last = room.messages.at(-1);
  const fallback = last?.error && last.author.type === 'agent' ? phoneWorkers(room).find((p) => p.id !== (last.author as any).id) : null;
  const who = typing[id];

  const send = async (text: string) => {
    setError('');
    const imgs = images;
    setImages([]);
    try {
      await runner.send(room.id, text, { images: imgs });
    } catch (err: any) {
      setError(err.message);
    }
  };
  const attach = async () => {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], base64: true, quality: 0.6, allowsMultipleSelection: true, selectionLimit: 3 });
    if (r.canceled) return;
    const added: { id: string; mime: string }[] = [];
    for (const a of r.assets) {
      if (!a.base64) continue;
      const imgId = newId('img_');
      const mime = a.mimeType || 'image/jpeg';
      await store.writeImage(imgId, { mime, data: a.base64 });
      added.push({ id: imgId, mime });
    }
    setImages((x) => [...x, ...added].slice(0, 3));
  };

  return (
    <Screen edges={['bottom']}>
      <Header title={room.title} sub={[lead ? `${MODE[room.mode] ? MODE[room.mode] + ' ' : ''}${lead.name}` : '', `AI ${room.participants.filter((p) => p.enabled).length}명`].filter(Boolean).join(' · ')} action="users" actionLabel="참가자" onAction={() => router.push(`/room/${room.id}/people`)} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={headerHeight}>
        <ScrollView ref={scroll} style={{ flex: 1 }} contentContainerStyle={{ padding: 16, gap: 16 }}>
          {macOnly.length && macStatus.state !== 'connected' ? <MacLinkRow state={macStatus.state} onConnect={() => router.push('/mac-pair')} /> : null}
          {!room.messages.length ? (
            <T style={[type.body, { color: colors.textMuted }]}>{room.topic ? `주제: ${room.topic}\n` : ''}첫 메시지를 보내면 AI들이 함께 답해요. @이름을 붙이면 그 AI만 답해요.</T>
          ) : null}
          {room.messages.map((m) => (
            <MessageView key={m.id} m={m} />
          ))}
          {fallback && !who ? (
            <View style={{ gap: 8 }}>
              <T style={[type.body, { color: colors.textMuted }]}>다른 AI로 이어서 답하게 할 수 있어요.</T>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Button label={`${fallback.name}로 이어서`} onPress={() => runner.run(room.id, '@' + fallback.name).catch((e) => setError(e.message))} />
                <Button label="AI 연결 보기" kind="secondary" onPress={() => router.push('/connect-ai')} />
              </View>
            </View>
          ) : null}
          {who ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: colors.success }} />
              <T style={type.caption}>{who}가 답하는 중</T>
            </View>
          ) : null}
          {error ? <T style={[type.caption, { color: colors.danger }]}>{error}</T> : null}
        </ScrollView>
        {images.length ? <T style={[type.caption, { paddingHorizontal: 16 }]}>사진 {images.length}장 붙임</T> : null}
        <Composer onSend={send} onAttach={attach} attachments={images.length} busy={!!who} onStop={() => runner.stop(room.id)} />
      </KeyboardAvoidingView>
    </Screen>
  );
}
