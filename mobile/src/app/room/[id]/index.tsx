// M03 대화방
import { useEffect, useRef, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { Platform, ScrollView, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useApp } from '../../../lib/app';
import { newId, openReviews, phoneWorkers, subjOf } from '../../../core/rooms';
import { API_TWIN, isComputerAi, shortPc } from '../../../core/answer';
import { connectedProviders, isPhoneProvider, keyFor } from '../../../core/providers';
import type { Message } from '../../../core/types';
import { Body, Button, Composer, Header, HeaderSub, MacLinkRow, MessageView, Screen, T } from '../../../ui/components';
import { colors, type } from '../../../ui/theme';
import { ReviewPick } from '../../../ui/ReviewPick';
import { useKeyboardInset } from '../../../ui/keyboard';

const MODE: Record<string, string> = { compare: '답 비교', debate: '토론' };

export default function RoomScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { store, runner, typing, macStatus, answerer } = useApp();
  const room = store.getRoom(id);
  const scroll = useRef<any>(null);
  const [images, setImages] = useState<{ id: string; mime: string }[]>([]);
  const [error, setError] = useState('');
  const [answering, setAnswering] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState<Message | null>(null); // the answer to have reviewed
  const keyboard = useKeyboardInset();
  const count = room?.messages.length || 0;
  // Follow the bottom by the real sizes: scroll when the content grows (a new or streaming
  // message) or the list gets shorter (keyboard, a taller composer). A timer after the
  // keyboard event ran before the list had shrunk and stopped 2-3 messages short
  // (iOS 27.2 simulator, 2026-12-25). Scrolling up stops following until the end is reached.
  const stick = useRef(true);
  // iOS keeps the top of the list under the title by a negative offset, and scrollToEnd stops at
  // 0: a conversation shorter than the screen would slide up behind the title.
  const header = useHeaderHeight();
  const size = useRef({ content: 0, list: 0 });
  const toEnd = (animated: boolean) => {
    if (!stick.current) return;
    const y = size.current.content - size.current.list;
    if (Platform.OS === 'ios' && y < 0) scroll.current?.scrollTo({ y: Math.max(y, -header), animated });
    else scroll.current?.scrollToEnd({ animated });
  };
  useEffect(() => {
    stick.current = true;
  }, [count, typing[id]?.name]);
  useEffect(() => {
    setTimeout(() => toEnd(true), 300);
  }, [keyboard, header]);

  if (!room) {
    return (
      <Screen>
        <Header title="대화방이 없어요" sub="다른 기기에서 지웠을 수 있어요" />
        <Body>{null}</Body>
      </Screen>
    );
  }
  const lead = room.participants.find((p) => p.id === room.leadId) || room.participants[0];
  const coLead = room.coLeadId ? room.participants.find((p) => p.id === room.coLeadId) : undefined;
  const leadLine = (room.mode || 'lead') === 'lead' ? (coLead && lead ? `공동 진행 담당 ${lead.name} · ${coLead.name}` : lead ? `진행 담당 ${lead.name}` : '') : lead ? `${MODE[room.mode] || room.mode} ${lead.name}` : '';
  const settings = store.getSettings();
  const onComputer = room.participants.some((p) => p.enabled && isComputerAi(p.provider));
  const pc = answerer.computers()[0];
  // "Claude · Gemini · 맥북 켜져 있음" once a computer is known, else who leads.
  const sub = onComputer && pc
    ? [...room.participants.filter((p) => p.enabled).map((p) => p.name).slice(0, 4), `${shortPc(pc.name)} ${pc.online ? '켜져 있음' : '꺼짐'}`]
    : [leadLine, `AI ${room.participants.filter((p) => p.enabled).length}명`];
  // Who could take over a question that is waiting for the computer.
  const helper = room.participants.find((p) => p.enabled && p.role !== 'reviewer' && isPhoneProvider(p.provider) && keyFor(p.provider, settings));
  const spare = helper ? undefined : connectedProviders(settings)[0];
  const handTo = helper || (spare ? { name: spare.label.replace(/ API$/, ''), provider: spare.id, model: spare.defaultModel } : undefined);
  const readOnly = !!room.archived;
  const actions = {
    canRetry: (ask: Message) => {
      const of = (x: Message) => (x.reviewAsk as { targetId?: string } | undefined)?.targetId;
      return room.messages.filter((x) => of(x) && of(x) === of(ask)).at(-1)?.id === ask.id;
    },
    canReview: (m: Message) => {
      const t = room.messages.find((x) => x.id === m.id);
      return !readOnly && !!t && t.author.type === 'agent' && !t.error && !['plan', 'review', 'adjudication', 'debate', 'verdict'].includes(t.kind || '') && runner.reviewersFor(room, t).length > 0;
    },
    onReview: (m: Message) => setReviewing(room.messages.find((x) => x.id === m.id) || null),
    onStopReview: runner.isRunning(room.id) ? () => runner.stop(room.id) : undefined,
    reviewOf: (m: Message) => {
      const target = room.messages.find((x) => x.id === m.reviewOf);
      return { fixer: room.participants.find((p) => p.enabled && p.id === target?.author.id)?.name, last: !readOnly && openReviews(room, m.reviewOf).at(-1)?.id === m.id };
    },
    onSettle: async (m: Message, choice: 'fix' | 'keep') => {
      setError('');
      await runner.settleReview(room.id, m.id, choice).catch((e) => setError(e.message));
    },
    busy: answering,
    onApproval: async (m: Message, d: 'approve' | 'reject') => {
      setAnswering(m.id);
      setError('');
      try {
        await runner.decideApproval(room.id, m.id, d);
      } catch (e: any) {
        setError(e.message);
      } finally {
        setAnswering(null);
      }
    },
    onNoOwner: async (m: Message, choice: 'mine' | 'connect') => {
      await runner.resolveNoOwner(room.id, m.id, choice).catch((e) => setError(e.message));
      if (choice === 'connect') router.push('/connect-ai');
    },
    handTo: handTo?.name,
    keyFor: (m: Message) => {
      const p = room.participants.find((x) => x.id === m.agentId);
      const twin = p && API_TWIN[p.provider];
      return twin && !keyFor(twin, store.getSettings()) ? `${p.llm || p.name} 키 연결` : '';
    },
    onWaiting: async (m: Message, choice: 'hand' | 'key') => {
      if (choice === 'key') {
        const p = room.participants.find((x) => x.id === m.agentId);
        return router.push(`/connect-ai?provider=${API_TWIN[p?.provider || ''] || 'gemini'}`);
      }
      setError('');
      await runner.handOver(room.id, m.id, handTo!).catch((e) => setError(e.message));
    },
  };
  const last = room.messages.at(-1);
  const fallback = last?.error && last.author.type === 'agent' ? phoneWorkers(room, runner.can).find((p) => p.id !== (last.author as any).id) : null;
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
      <Header title={room.title} sub={sub.filter(Boolean).join(' · ')} action="users" actionLabel="AI와 팀" onAction={() => router.push(`/room/${room.id}/people`)} />
      {/* Lift the composer by exactly the keyboard's height above the bottom safe area. The old
          KeyboardAvoidingView with keyboardVerticalOffset={headerHeight} pushed it a header's
          height too far (126pt gap, 178pt once the large title stopped collapsing; iOS 27.2
          simulator, 2026-12-25). Android keeps its old behavior. */}
      <View style={{ flex: 1, paddingBottom: Platform.OS === 'ios' && !reviewing ? keyboard : 0 }}>
        {/* Same as Body: keeps iOS from tracking this ScrollView for the large title. When it
            was tracked, closing a sheet with the keyboard up (the screen resizes,
            scrollToEnd runs) left the title area empty until the screen was reopened
            (iOS 27.2 simulator, 2026-12-25). */}
        <View collapsable={false} />
        <ScrollView
          ref={scroll}
          style={{ flex: 1 }}
          onContentSizeChange={(_, h) => {
            size.current.content = h;
            toEnd(true);
          }}
          onLayout={(e) => {
            size.current.list = e.nativeEvent.layout.height;
            toEnd(false);
          }}
          scrollToOverflowEnabled // iOS: else scrollTo stops at 0 too, see toEnd
          scrollEventThrottle={100}
          onScroll={(e) => {
            const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
            stick.current = contentOffset.y + layoutMeasurement.height >= contentSize.height - 48;
          }}
          contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{ padding: 16, paddingTop: 0, gap: 16 }}>
          <HeaderSub />
          {onComputer && !pc && macStatus.state !== 'connected' ? <MacLinkRow state={macStatus.state} onConnect={() => router.push('/mac-pair')} /> : null}
          {!room.messages.length ? (
            <T style={[type.body, { color: colors.textMuted }]}>{room.topic ? `주제: ${room.topic}\n` : ''}첫 메시지를 보내면 AI들이 함께 답해요. @이름을 붙이면 그 AI만 답해요.</T>
          ) : null}
          {room.messages.map((m) => (
            <MessageView key={m.id} m={m} actions={actions} />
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
          {who?.text ? (
            <MessageView m={{ id: 'live', createdAt: '', author: { type: 'agent', id: 'live', name: who.name }, content: who.text, via: who.via }} />
          ) : null}
          {who ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: colors.success }} />
              <T style={type.caption}>{subjOf(who.name)} {who.where ? `${who.where} 쓰는 중` : '답하는 중'}</T>
            </View>
          ) : null}
          {error ? <T style={[type.caption, { color: colors.danger }]}>{error}</T> : null}
        </ScrollView>
        {images.length ? <T style={[type.caption, { paddingHorizontal: 16 }]}>사진 {images.length}장 붙임</T> : null}
        <Composer onSend={send} onAttach={attach} attachments={images.length} busy={!!who} onStop={() => runner.stop(room.id)} />
      </View>
      {reviewing ? (
        <ReviewPick
          ais={runner.reviewersFor(room, reviewing)}
          roleOf={(p) => (p.role === 'reviewer' ? '검토자' : p.id === room.leadId || p.id === room.coLeadId ? '진행 담당' : '작업자')}
          onClose={() => setReviewing(null)}
          onSend={(ids, focus) => {
            const target = reviewing;
            setReviewing(null);
            setError('');
            runner.requestReview(room.id, target.id, ids, focus).catch((e) => setError(e.message));
          }}
        />
      ) : null}
    </Screen>
  );
}
