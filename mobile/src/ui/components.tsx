// Building blocks matching the Figma design system (App Components: Mobile Header,
// Mobile Tab Bar, Mac Link, Mobile Composer, Message, List Item, Radio Row, …).
// Plain text, left alignment and top/bottom divider lines; no tinted banners.
import { useState, type ReactNode } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View, type TextInputProps, type ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack } from 'expo-router';
import type { SFSymbol } from 'sf-symbols-typescript';
import { colors, radius, type, identityColor } from './theme';
import { Icon, type IconName } from './icons';
import type { Message } from '../core/types';

// Korean text wraps at word boundaries where the platform supports it.
export const T = (props: React.ComponentProps<typeof Text>) => <Text lineBreakStrategyIOS="hangul-word" textBreakStrategy="highQuality" {...props} />;

export function Screen({ children, edges = [] }: { children: ReactNode; edges?: ('top' | 'bottom')[] }) {
  return (
    <SafeAreaView edges={edges} style={{ flex: 1, backgroundColor: colors.bg }}>
      {children}
    </SafeAreaView>
  );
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
  return (
    <>
      <Stack.Screen options={options} />
      {sub ? (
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
      <Switch value={value} onValueChange={onChange} disabled={disabled} trackColor={{ true: colors.accent, false: colors.surface2 }} thumbColor="#fff" />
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

export function MessageView({ m }: { m: Message }) {
  const a = m.author;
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
  const final = m.kind === 'synthesis';
  const sub = m.error ? (m.errorKind === 'quota' ? '무료 한도' : m.errorKind === 'key' ? '키 확인' : '오류') : final ? '최종 답' : m.kind === 'plan' ? '나눠 맡김' : [a.type === 'agent' ? a.model : '', ''].filter(Boolean).join('');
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
  if (!scroll) return <View style={[{ flex: 1, paddingHorizontal: 16, paddingBottom: 16, gap: 12 }, style]}>{children}</View>;
  return (
    <ScrollView style={{ flex: 1 }} contentInsetAdjustmentBehavior="automatic" contentContainerStyle={[{ paddingHorizontal: 16, paddingBottom: 24, gap: 12 }, style]} keyboardShouldPersistTaps="handled">
      {children}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  sub: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 12 },
  headerBtn: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 24 },
  macRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  dot: { width: 8, height: 8, borderRadius: 4 },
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
