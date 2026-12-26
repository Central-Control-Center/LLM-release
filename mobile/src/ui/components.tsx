// Building blocks matching the Figma design system (App Components: Mobile Header,
// Mobile Tab Bar, Mac Link, Mobile Composer, Message, List Item, Radio Row, …).
// Plain text, left alignment and top/bottom divider lines; no tinted banners.
import { Children, createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View, type TextInputProps, type ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack } from 'expo-router';
import type { SFSymbol } from 'sf-symbols-typescript';
import { colors, radius, type, identityColor } from './theme';
import { Icon, type IconName } from './icons';
import { keepAll } from './keepAll';
import { useKeyboardInset } from './keyboard';
import type { Message } from '../core/types';
import { pcName, viaMeta, type Via } from '../core/answer';
import { subjOf } from '../core/korean';
import { ago } from '../core/time';
import { reviewAskOf, reviewOf } from '../core/rooms';

// Korean text wraps by word, like CSS word-break: keep-all (다희, 2026-12-15).
// iOS has 'hangul-word' but still splits "1박"; Android has no word mode for Korean
// at all and breaks "대화/방". A WORD JOINER (U+2060) after each Hangul letter (and
// between a digit or Latin letter and the Hangul that follows) keeps a word together
// on both. Spaces stay breakable, so long sentences still wrap.
const keepAllChildren = (children: ReactNode): ReactNode => Children.map(children, (c) => (typeof c === 'string' ? keepAll(c) : c));
export const T = ({ children, ...props }: React.ComponentProps<typeof Text>) => (
  <Text lineBreakStrategyIOS="hangul-word" textBreakStrategy="highQuality" {...props}>
    {keepAllChildren(children)}
  </Text>
);

// The header's one-line sub is drawn as the first line of the scrolling content.
// iOS large title (Mac mini simulator checks, 2026-12-20): text placed above the
// ScrollView sits under the large title and is hidden, and a ScrollView that is the
// screen's very first child makes iOS drop the large title itself. So Body wraps
// its ScrollView in a View (like the room's KeyboardAvoidingView) and draws the sub
// inside it.
const SubCtx = createContext<{ sub?: string; setSub: (s?: string) => void } | null>(null);

export function Screen({ children, edges = [] }: { children: ReactNode; edges?: ('top' | 'bottom')[] }) {
  const [sub, setSub] = useState<string | undefined>();
  return (
    <SubCtx.Provider value={{ sub, setSub }}>
      <SafeAreaView edges={edges} style={{ flex: 1, backgroundColor: colors.bg }}>
        {children}
      </SafeAreaView>
    </SubCtx.Provider>
  );
}

// For screens with their own ScrollView (the room): put this first inside it.
export function HeaderSub() {
  const sub = useContext(SubCtx)?.sub;
  return sub ? (
    <T style={[type.caption, s.subIn]} numberOfLines={2}>
      {sub}
    </T>
  ) : null;
}

// SF Symbols for the iOS header buttons (Figma: Mobile Header, round glass buttons).
const SF_ICON: Partial<Record<IconName, SFSymbol>> = { plus: 'plus', x: 'xmark', refresh: 'arrow.clockwise', users: 'person.2' };

// The header is the OS's own: a large title navigation bar on iPhone and a Material
// top app bar on Android (Figma v0.2.0 Mobile Header, platform=ios|android).
// The screen must live in a Stack; the one-line sub sits right under it.
export function Header({ title, sub, action, onAction, actionLabel }: { title: string; sub?: string; action?: IconName; onAction?: () => void; actionLabel?: string }) {
  const label = actionLabel || title;
  const options: Record<string, unknown> = { title };
  if (action && onAction) {
    const sf = SF_ICON[action];
    if (Platform.OS === 'ios' && sf) {
      options.unstable_headerRightItems = () => [{ type: 'button', label, icon: { type: 'sfSymbol', name: sf }, onPress: onAction, accessibilityLabel: label }];
    } else {
      options.headerRight = () => (
        <Pressable onPress={onAction} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [s.headerBtn, pressed && { opacity: 0.6 }]} hitSlop={4}>
          <Icon name={action} size={24} />
        </Pressable>
      );
    }
  }
  const ctx = useContext(SubCtx);
  useEffect(() => {
    ctx?.setSub(sub);
  }, [sub]);
  return (
    <>
      <Stack.Screen options={options} />
      {sub && !ctx ? (
        <T style={[type.caption, s.sub]} numberOfLines={2}>
          {sub}
        </T>
      ) : null}
    </>
  );
}

export type MacState = 'connected' | 'offline' | 'none';
export function MacLinkRow({ state, detail, onConnect }: { state: MacState; detail?: string; onConnect?: () => void }) {
  const title = state === 'connected' ? '맥과 연결됨' : state === 'offline' ? '맥이 꺼져 있어요' : '맥 없이 쓰는 중';
  const text = detail ?? (state === 'connected' ? '같은 Wi-Fi · 실시간' : state === 'offline' ? '마지막으로 동기화한 기록까지 보여요' : '세션 모음과 작업 모드는 맥이 필요해요');
  return (
    <View style={s.macRow}>
      <View style={[s.dot, { backgroundColor: state === 'connected' ? colors.success : colors.textMuted }]} />
      <T style={type.label}>{title}</T>
      <T style={[type.caption, { flex: 1 }]} numberOfLines={1}>
        {text}
      </T>
      {state === 'none' && onConnect ? (
        <Pressable onPress={onConnect} hitSlop={8}>
          <T style={[type.label, { color: colors.accentText }]}>연결</T>
        </Pressable>
      ) : null}
    </View>
  );
}

// The account's computers over the hub (Figma v0.3.0 M22-1, M22-4).
export function ComputersRow({ all, live }: { all: { id?: string; name: string; online: boolean; lastSeenAt?: string }[]; live: boolean }) {
  const on = live ? all.filter((d) => d.online) : [];
  const names = (l: typeof all) => l.map((d) => pcName(d, all)).join(', ');
  const title = !live ? '연결하는 중' : on.length > 1 ? `컴퓨터 ${on.length}대 켜져 있음` : on.length ? `${names(on)} 켜져 있음` : all.length > 1 ? '컴퓨터가 모두 꺼져 있어요' : `${subjOf(names(all))} 꺼져 있어요`;
  const text = !live ? names(all) : on.length > 1 ? `${names(on)} · 밖에서도 실시간` : on.length ? '밖에서도 실시간' : all[0]?.lastSeenAt ? `${ago(all[0].lastSeenAt)}까지 켜져 있었어요` : '';
  return (
    <View style={s.macRow}>
      <View style={[s.dot, { backgroundColor: on.length ? colors.success : colors.textMuted }]} />
      <T style={type.label}>{title}</T>
      <T style={[type.caption, { flex: 1 }]} numberOfLines={1}>
        {text}
      </T>
    </View>
  );
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return <T style={[type.label, { color: colors.textMuted, marginTop: 14, marginBottom: 2 }]}>{children}</T>;
}

export function ListRow({ title, meta, metaColor, running, onPress, right }: { title: string; meta?: string; metaColor?: string; running?: boolean; onPress?: () => void; right?: ReactNode }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.listRow, pressed && { backgroundColor: colors.surface }]}>
      <View style={{ flex: 1 }}>
        <T style={type.bodyStrong} numberOfLines={1}>
          {title}
        </T>
        {meta ? (
          <T style={[type.caption, running && { color: colors.success }, metaColor ? { color: metaColor } : null]} numberOfLines={2}>
            {meta}
          </T>
        ) : null}
      </View>
      {right}
    </Pressable>
  );
}

export function StatusRow({ title, status, statusColor, meta, onPress }: { title: string; status: string; statusColor: string; meta?: string; onPress?: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.listRow, pressed && { backgroundColor: colors.surface }]}>
      <View style={{ flex: 1 }}>
        <T style={type.bodyStrong} numberOfLines={1}>
          {title}
        </T>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View style={[s.dot, { width: 6, height: 6, backgroundColor: statusColor }]} />
          <T style={[type.caption, { color: statusColor, flexShrink: 1 }]} numberOfLines={1}>
            {status}
          </T>
          {meta ? (
            <T style={[type.caption, { flexShrink: 1 }]} numberOfLines={1}>
              {meta}
            </T>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}

// 설정 › AI 상태: name, state in colour, one line under it (Figma v0.3.0 M21).
export function StateRow({ title, state, stateColor, meta, onPress }: { title: string; state: string; stateColor: string; meta: string; onPress?: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={({ pressed }) => [s.stateRow, pressed && { backgroundColor: colors.surface }]}>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
        <T style={type.bodyStrong}>{title}</T>
        <T style={[type.caption, { color: stateColor }]}>{state}</T>
      </View>
      <T style={type.caption}>{meta}</T>
    </Pressable>
  );
}

export function RadioRow({ title, description, selected, onPress }: { title: string; description?: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="radio" accessibilityState={{ selected }} style={s.radioRow}>
      <View style={[s.radio, selected && { borderColor: colors.accent }]}>{selected ? <View style={s.radioDot} /> : null}</View>
      <View style={{ flex: 1 }}>
        <T style={type.bodyStrong}>{title}</T>
        {description ? <T style={type.caption}>{description}</T> : null}
      </View>
    </Pressable>
  );
}

export function Button({ label, onPress, kind = 'primary', size = 'md', disabled, busy, style }: { label: string; onPress?: () => void; kind?: 'primary' | 'secondary' | 'ghost' | 'danger'; size?: 'md' | 'lg'; disabled?: boolean; busy?: boolean; style?: ViewStyle }) {
  const bg = kind === 'primary' ? colors.accent : kind === 'secondary' ? colors.surface2 : kind === 'danger' ? colors.dangerTint : 'transparent';
  const fg = kind === 'primary' ? colors.onAccent : kind === 'danger' ? colors.danger : colors.text;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      accessibilityRole="button"
      style={({ pressed }) => [
        s.button,
        size === 'lg' && { height: 48 },
        { backgroundColor: bg, opacity: disabled ? 0.45 : pressed ? 0.8 : 1 },
        kind === 'ghost' && { borderWidth: 1, borderColor: colors.border },
        style,
      ]}
    >
      {busy ? <ActivityIndicator color={fg} /> : <T style={[type.label, { color: fg }, size === 'lg' && { fontSize: 15 }]}>{label}</T>}
    </Pressable>
  );
}

export function Field({ label, focusBorder = true, ...props }: TextInputProps & { label?: string; focusBorder?: boolean }) {
  const [focus, setFocus] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      {label ? <T style={type.label}>{label}</T> : null}
      <TextInput
        placeholderTextColor={colors.textMuted}
        autoCapitalize="none"
        autoCorrect={false}
        {...props}
        onFocus={(e) => (setFocus(true), props.onFocus?.(e))}
        onBlur={(e) => (setFocus(false), props.onBlur?.(e))}
        style={[s.field, focus && focusBorder && { borderColor: colors.accent }, props.style]}
      />
    </View>
  );
}

export function ToggleRow({ title, meta, value, onChange, disabled }: { title: string; meta?: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <View style={[s.listRow, { gap: 12 }]}>
      <View style={{ flex: 1 }}>
        <T style={type.bodyStrong}>{title}</T>
        {meta ? <T style={type.caption}>{meta}</T> : null}
      </View>
      <Switch value={value} onValueChange={onChange} disabled={disabled} accessibilityLabel={title} accessibilityHint={meta} trackColor={{ true: colors.accent, false: colors.surface2 }} thumbColor="#fff" />
    </View>
  );
}

export function Avatar({ name }: { name: string }) {
  const c = identityColor(name);
  return (
    <View style={[s.avatar, { backgroundColor: c + '26' }]}>
      <T style={[type.label, { color: c }]}>{(name.trim()[0] || '?').toUpperCase()}</T>
    </View>
  );
}

const STATUS: Record<string, [string, string]> = { working: ['작업 중', colors.success], idle: ['대기 중', colors.textMuted], quiet: ['뜸함', colors.warning], off: ['꺼짐', colors.textMuted] };

// Figma App Components › AI Status Row (status=working|idle|quiet|off).
export function AIStatusRow({ name, roomRole, status, note, role, meta, where, muted, onPress, onBell }: { name: string; roomRole: string; status: string; note?: string; role: string; meta: string; where: string; muted?: boolean; onPress?: () => void; onBell?: () => void }) {
  const [label, color] = STATUS[status] || STATUS.idle;
  const off = status === 'off';
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.statusRow, pressed && { backgroundColor: colors.surface }]}>
      <Avatar name={name} />
      <View style={{ flex: 1, gap: 2, opacity: off ? 0.55 : 1 }}>
        <View style={{ flexDirection: 'row', gap: 6, alignItems: 'baseline', flexWrap: 'wrap' }}>
          <T style={type.bodyStrong}>{name}</T>
          <T style={[type.caption, { color: colors.accentText }]}>{roomRole}</T>
          <T style={[type.caption, { color }]}>{note && status === 'quiet' ? `${label} · ${note}` : label}</T>
        </View>
        <T style={type.caption} numberOfLines={1}>
          {role}
        </T>
        <T style={type.caption} numberOfLines={1}>
          {meta}
        </T>
      </View>
      <T style={type.caption}>{where}</T>
      <Pressable onPress={onBell} hitSlop={10} accessibilityRole="switch" accessibilityState={{ checked: !muted }} accessibilityLabel={muted ? `${name} 알림 켜기` : `${name} 알림 끄기`}>
        <Icon name={muted ? 'bell-off' : 'bell'} size={18} color={colors.textMuted} />
      </Pressable>
    </Pressable>
  );
}

// Figma App Components › Skill Row (state=on|off|check).
export function SkillRow({ title, desc, usedBy, state, isNew, onPress }: { title: string; desc: string; usedBy: string; state: 'on' | 'off' | 'check'; isNew?: boolean; onPress?: () => void }) {
  const [label, color] = state === 'on' ? ['켜짐', colors.success] : state === 'check' ? ['확인 필요', colors.warning] : ['꺼짐', colors.textMuted];
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.statusRow, pressed && { backgroundColor: colors.surface }]}>
      <View style={{ flex: 1, gap: 2 }}>
        <View style={{ flexDirection: 'row', gap: 6, alignItems: 'baseline', flexWrap: 'wrap' }}>
          <T style={type.bodyStrong}>{title}</T>
          <T style={[type.caption, { color }]}>{label}</T>
          {isNew ? <T style={[type.caption, { color: colors.accentText }]}>새로 추가</T> : null}
        </View>
        <T style={type.caption} numberOfLines={2}>
          {desc}
        </T>
      </View>
      <T style={type.caption}>{usedBy}</T>
      <Icon name="chevron" size={16} color={colors.textMuted} rotate={-90} />
    </Pressable>
  );
}

// 설정 › 지침: one AI's 기본 지침 (Figma design system › Instruction Row, state=set|empty).
export function InstructionRow({ title, desc, meta, set, onPress }: { title: string; desc: string; meta: string; set: boolean; onPress?: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.statusRow, pressed && { backgroundColor: colors.surface }]}>
      <View style={{ flex: 1, gap: 2 }}>
        <View style={{ flexDirection: 'row', gap: 6, alignItems: 'baseline', flexWrap: 'wrap' }}>
          <T style={type.bodyStrong}>{title}</T>
          <T style={[type.caption, { color: set ? colors.success : colors.textMuted }]}>{set ? '모든 방' : '없음'}</T>
        </View>
        <T style={type.caption} numberOfLines={2}>
          {desc}
        </T>
      </View>
      <T style={type.caption}>{meta}</T>
      <Icon name="chevron" size={16} color={colors.textMuted} rotate={-90} />
    </Pressable>
  );
}

// Approval / no-owner card in a room (Figma v0.3.0 M09): a tag line, the ask, buttons.
export function ActionCard({ tag, tagColor, text, children }: { tag: string; tagColor: string; text: string; children?: ReactNode }) {
  return (
    <View style={s.card}>
      <T style={[type.caption, { color: tagColor }]}>{tag}</T>
      <T style={type.body}>{text}</T>
      {children ? <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>{children}</View> : null}
    </View>
  );
}

export type MessageActions = {
  onApproval?: (m: Message, d: 'approve' | 'reject') => void;
  onNoOwner?: (m: Message, choice: 'mine' | 'connect') => void;
  onWaiting?: (m: Message, choice: 'hand' | 'key') => void; // M20-3
  handTo?: string; // the AI that can answer now
  keyFor?: (m: Message) => string; // "Claude 키 연결", '' when a key can't help
  busy?: string | null; // message id being answered
  canRetry?: (ask: Message) => boolean; // nothing newer was asked about the same answer
  canReview?: (m: Message) => boolean; // 다른 AI에게 검토 요청 (M24)
  onReview?: (m: Message) => void;
  onStopReview?: () => void; // set while the review runs on this phone
  reviewOf?: (m: Message) => { fixer?: string; last: boolean }; // whose answer it is, and whether this is the last open one
  onSettle?: (m: Message, choice: 'fix' | 'keep') => void;
};

const clock = (iso?: unknown) => (typeof iso === 'string' && iso ? new Date(iso).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' }) : '');

export function MessageView({ m, actions }: { m: Message; actions?: MessageActions }) {
  const a = m.author;
  const busy = actions?.busy === m.id;
  if (m.kind === 'no-owner') {
    const st = (m.noOwner as { state?: string } | undefined)?.state || 'pending';
    if (st !== 'pending') return <T style={type.caption}>{st === 'mine' ? `"${m.task}" 일은 내가 직접 하기로 했어요.` : `"${m.task}" 일은 AI를 연결해서 맡기기로 했어요.`}</T>;
    return (
      <View style={{ gap: 8 }}>
        <T style={type.caption}>{m.content}</T>
        <ActionCard tag="맡을 AI가 없어요" tagColor={colors.textMuted} text={`"${m.task}" 일을 할 수 있는 AI를 연결하거나, 이 일은 내가 직접 할 수 있어요.`}>
          <Button label="AI 연결하러 가기" kind="secondary" disabled={busy} onPress={() => actions?.onNoOwner?.(m, 'connect')} />
          <Button label="내가 할게요" kind="ghost" busy={busy} onPress={() => actions?.onNoOwner?.(m, 'mine')} />
        </ActionCard>
      </View>
    );
  }
  if (m.kind === 'waiting') {
    if ((m.waiting as { state?: string } | undefined)?.state !== 'pending') return <T style={type.caption}>{m.content}</T>;
    const key = actions?.keyFor?.(m) || '';
    return (
      <ActionCard tag={a.name} tagColor={colors.warning} text={`${m.content}${actions?.handTo ? ` 급하면 지금 답할 수 있는 ${actions.handTo}에게 맡겨도 돼요.` : ''}`}>
        {actions?.handTo ? <Button label={`${actions.handTo}에게 맡기기`} busy={busy} onPress={() => actions?.onWaiting?.(m, 'hand')} /> : null}
        {key ? <Button label={key} kind="secondary" disabled={busy} onPress={() => actions?.onWaiting?.(m, 'key')} /> : null}
      </ActionCard>
    );
  }
  const ask = reviewAskOf(m);
  if (ask) {
    const lines = ask.state === 'failed' ? (ask.failed || []).map((f) => `${subjOf(f.name)} ${f.why} 검토하지 못했어요`) : [`${m.content}${ask.state === 'running' ? ' · 살펴보는 중' : ask.state === 'stopped' ? ' · 멈췄어요' : ''}`];
    return (
      <View style={{ alignItems: 'center', gap: 8 }}>
        {lines.map((l) => (
          <T key={l} style={[type.caption, { textAlign: 'center' }]}>
            {l}
          </T>
        ))}
        {ask.state === 'running' && actions?.onStopReview ? <Button label="멈추기" kind="ghost" onPress={actions.onStopReview} /> : null}
        {(ask.state === 'failed' || ask.state === 'stopped') && actions?.canRetry?.(m) && actions.canReview?.({ ...m, id: ask.targetId }) ? <Button label={ask.state === 'failed' ? '다른 AI 고르기' : '다시 맡기기'} kind="secondary" onPress={() => actions.onReview?.({ ...m, id: ask.targetId })} /> : null}
      </View>
    );
  }
  if (m.kind === 'via' || m.kind === 'skipped') return <T style={type.caption}>{m.content}</T>;
  if (a.type === 'system' && (m.kind === 'handoff' || m.kind === 'skill' || a.id === 'handoff')) {
    return <T style={type.caption}>{m.kind === 'skill' ? `${a.name} · ${m.content}` : m.content}</T>;
  }
  const appr = m.approval as { text: string; state: string; decidedAt?: string } | undefined;
  const card = appr ? (
    appr.state === 'pending' ? (
      <ActionCard tag={`승인이 필요해요 · ${a.name}`} tagColor={colors.warning} text={appr.text}>
        <Button label="승인" busy={busy} onPress={() => actions?.onApproval?.(m, 'approve')} />
        <Button label="거절" kind="secondary" disabled={busy} onPress={() => actions?.onApproval?.(m, 'reject')} />
      </ActionCard>
    ) : (
      <ActionCard tag={`${appr.state === 'approved' ? '승인했어요' : '거절했어요'}${appr.decidedAt ? ` · ${clock(appr.decidedAt)}` : ''}`} tagColor={appr.state === 'approved' ? colors.success : colors.textMuted} text={appr.text} />
    )
  ) : null;
  if (card) {
    return (
      <View style={{ gap: 12 }}>
        <MessageView m={{ ...m, approval: undefined }} />
        {card}
      </View>
    );
  }
  if (a.type === 'human') {
    return (
      <View style={s.human}>
        <T style={type.body}>{m.content}</T>
        {m.images?.length ? <T style={type.caption}>사진 {m.images.length}장</T> : null}
      </View>
    );
  }
  if (a.type === 'system') {
    return (
      <View style={{ flexDirection: 'row', gap: 8, paddingLeft: 36 }}>
        <T style={[type.caption, { color: colors.text }]}>{a.name}</T>
        <T style={[type.caption, { flex: 1 }]}>{m.content}</T>
      </View>
    );
  }
  const review = reviewOf(m);
  const settle = review?.state === 'open' ? actions?.reviewOf?.(m) : undefined;
  const final = m.kind === 'synthesis';
  const sub = m.error ? (m.errorKind === 'quota' ? '무료 한도' : m.errorKind === 'key' ? '키 확인' : '오류') : review ? ['검토 의견', review.points ? `고칠 점 ${review.points}개` : review.points === 0 ? '고칠 점 없음' : ''].filter(Boolean).join(' · ') : m.kind === 'revised' ? `${((m.revisedFrom as string[]) || []).join(', ')} 의견을 반영함` : final ? '최종 답' : m.kind === 'plan' ? '나눠 맡김' : viaMeta(m.via as Via | undefined) || (a.type === 'agent' && a.model) || '';
  return (
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <Avatar name={a.name} />
      <View style={{ flex: 1, gap: 2 }}>
        <View style={{ flexDirection: 'row', gap: 6, alignItems: 'baseline' }}>
          <T style={type.bodyStrong}>{a.name}</T>
          {sub ? <T style={[type.caption, m.error && { color: colors.danger }]}>{sub}</T> : null}
        </View>
        <View style={final ? s.finalBox : null}>
          <T selectable style={[type.body, m.error && { color: colors.textMuted }]}>
            {m.content}
          </T>
        </View>
        {settle?.last ? (
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
            {settle.fixer ? <Button label={`${settle.fixer}에게 고쳐 달라고 하기`} kind="secondary" busy={busy} onPress={() => actions?.onSettle?.(m, 'fix')} /> : null}
            <Button label="그대로 두기" kind="ghost" disabled={busy} onPress={() => actions?.onSettle?.(m, 'keep')} />
          </View>
        ) : review?.state === 'fixing' || review?.state === 'kept' ? (
          <T style={type.caption}>{review.state === 'kept' ? '그대로 두기로 했어요' : '의견을 반영해 고치는 중'}</T>
        ) : !review && actions?.canReview?.(m) ? (
          <Pressable onPress={() => actions.onReview?.(m)} hitSlop={10} accessibilityRole="button" style={{ alignSelf: 'flex-start', marginTop: 6 }}>
            <T style={[type.label, { color: colors.accentText }]}>다른 AI에게 검토 요청</T>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

export function Composer({ onSend, onAttach, busy, onStop, placeholder = '메시지 · @이름으로 한 AI만', attachments = 0 }: { onSend: (text: string) => void; onAttach?: () => void; busy?: boolean; onStop?: () => void; placeholder?: string; attachments?: number }) {
  const [text, setText] = useState('');
  const send = () => {
    const t = text.trim();
    if (!t) return;
    setText('');
    onSend(t);
  };
  return (
    <View style={s.composer}>
      {onAttach ? (
        <Pressable onPress={onAttach} hitSlop={8} accessibilityLabel="사진 붙이기">
          <Icon name="clip" size={22} color={attachments ? colors.accentText : colors.textMuted} />
        </Pressable>
      ) : null}
      <TextInput value={text} onChangeText={setText} placeholder={placeholder} placeholderTextColor={colors.textMuted} multiline style={s.composerField} />
      {busy ? (
        <Pressable onPress={onStop} style={[s.send, { backgroundColor: colors.surface2 }]} accessibilityLabel="멈춤">
          <Icon name="stop" size={18} />
        </Pressable>
      ) : (
        <Pressable onPress={send} style={[s.send, !text.trim() && { opacity: 0.5 }]} accessibilityLabel="보내기">
          <Icon name="send" size={18} color={colors.onAccent} />
        </Pressable>
      )}
    </View>
  );
}

// Left-aligned empty state: what's missing, why it matters, the next button.
export function Empty({ title, text, children }: { title: string; text: string; children?: ReactNode }) {
  return (
    <View style={{ gap: 8, paddingTop: 16 }}>
      <T style={type.heading}>{title}</T>
      <T style={[type.body, { color: colors.textMuted }]}>{text}</T>
      {children ? <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>{children}</View> : null}
    </View>
  );
}

export function ErrorLine({ text }: { text: string }) {
  return (
    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
      <View style={{ paddingTop: 2 }}>
        <Icon name="alert" size={16} color={colors.danger} />
      </View>
      <T style={[type.body, { color: colors.danger, flex: 1 }]}>{text}</T>
    </View>
  );
}

export function Body({ children, scroll = true, style }: { children: ReactNode; scroll?: boolean; style?: ViewStyle }) {
  // Android draws edge to edge, so the window doesn't shrink for the keyboard: leave room
  // under the content to scroll the save button above it. iOS moves the insets itself
  // (automaticallyAdjustKeyboardInsets), but when the keyboard opens React Native clamps the
  // offset to contentInset.top, which leaves out the large title's automatic inset: a field
  // near the top then jumps under the title. scrollToOverflowEnabled skips that clamp
  // (iOS 27.2 simulator, 2026-12-25).
  const keyboard = useKeyboardInset();
  if (!scroll)
    return (
      <View style={[{ flex: 1, paddingHorizontal: 16, paddingBottom: 16, gap: 12 }, style]}>
        <HeaderSub />
        {children}
      </View>
    );
  return (
    <View style={{ flex: 1 }}>
      {/* Keeps iOS from tracking this ScrollView for the large title: when it is
          tracked, the large title is not drawn or never comes back after a scroll
          (iOS 27.2 simulator, 2026-12-20). */}
      <View collapsable={false} />
      <ScrollView style={{ flex: 1 }} contentInsetAdjustmentBehavior="automatic" automaticallyAdjustKeyboardInsets scrollToOverflowEnabled contentContainerStyle={[{ paddingHorizontal: 16, paddingBottom: 24 + (Platform.OS === 'android' ? keyboard : 0), gap: 12 }, style]} keyboardShouldPersistTaps="handled">
        <HeaderSub />
        {children}
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  sub: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 12 },
  subIn: { paddingTop: 4, paddingBottom: 4 },
  headerBtn: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 24 },
  macRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  dot: { width: 8, height: 8, borderRadius: 4 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 4, paddingVertical: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  stateRow: { gap: 4, paddingVertical: 14, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  card: { backgroundColor: colors.surface, borderRadius: radius.md, padding: 12, gap: 8 },
  listRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 10, borderRadius: radius.md },
  radioRow: { flexDirection: 'row', gap: 12, alignItems: 'flex-start', paddingVertical: 8 },
  radio: { width: 18, height: 18, borderRadius: 9, borderWidth: 1.5, borderColor: colors.textMuted, alignItems: 'center', justifyContent: 'center', marginTop: 2 },
  radioDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accent },
  button: { height: 38, paddingHorizontal: 16, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  field: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.surface, borderRadius: radius.md, paddingHorizontal: 12, paddingVertical: 10, color: colors.text, fontSize: 14 },
  avatar: { width: 28, height: 28, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  human: { alignSelf: 'stretch', backgroundColor: colors.surface2, borderRadius: radius.md, padding: 12, gap: 4 },
  finalBox: { backgroundColor: colors.surface, borderRadius: radius.md, padding: 12, marginTop: 4 },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingHorizontal: 12, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, backgroundColor: colors.bg },
  composerField: { flex: 1, maxHeight: 120, backgroundColor: colors.surface, borderRadius: 20, paddingHorizontal: 14, paddingTop: 10, paddingBottom: 10, color: colors.text, fontSize: 14 },
  send: { width: 38, height: 38, borderRadius: 19, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
});
