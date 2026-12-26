import { useEffect, type ReactNode } from 'react';
import { router, Stack } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { View } from 'react-native';
import { AppProvider, useApp } from '../lib/app';
import { payload } from '../lib/push';
import { colors } from '../ui/theme';
import { stackScreenOptions } from '../ui/nav';

// Modals close with their own ✕ (Header action), so no back arrow next to it on Android.
const modal = { presentation: 'modal' as const, headerBackVisible: false };

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AppProvider>
        <StatusBar style="light" />
        <Stack screenOptions={stackScreenOptions} screenLayout={({ children }) => <ReadyGate>{children}</ReadyGate>}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="onboarding" options={{ headerShown: false, gestureEnabled: false }} />
          <Stack.Screen name="connect-ai" options={modal} />
          <Stack.Screen name="new-room" options={modal} />
          <Stack.Screen name="sync-login" options={modal} />
          <Stack.Screen name="sync-keys" options={modal} />
          <Stack.Screen name="mac-pair" options={modal} />
          <Stack.Screen name="mac-claude" options={modal} />
          <Stack.Screen name="approval/[id]" options={modal} />
          <Stack.Screen name="notifications" options={{ title: '알림' }} />
          <Stack.Screen name="skills/import" options={{ ...modal, title: '스킬 가져오기', headerLargeTitleEnabled: false }} />
        </Stack>
        <OpenFromNotification />
      </AppProvider>
    </SafeAreaProvider>
  );
}

// Screens copy saved values into their form state when they first draw. A link that opens
// a closed app straight onto a screen would otherwise draw it before the store has loaded,
// show empty fields, and save them over the real values.
function ReadyGate({ children }: { children: ReactNode }) {
  const { ready } = useApp();
  if (!ready) return <View style={{ flex: 1, backgroundColor: colors.bg }} />;
  return <>{children}</>;
}

// A tapped notification opens what it was about, also when it started the app.
function OpenFromNotification() {
  const { ready, onboarded, sync, store } = useApp();
  const tapped = Notifications.useLastNotificationResponse();
  useEffect(() => {
    if (!ready || !onboarded || !tapped) return;
    Notifications.clearLastNotificationResponse();
    const p = payload(tapped.notification);
    if (!p?.kind || p.kind === 'test') return;
    const to = sync.openRef(p.from, p.ref);
    router.navigate('/inbox');
    if (to?.edit) router.push(`/approval/${encodeURIComponent(to.edit)}`);
    else if (to?.room && store.getRoom(to.room)) router.push(`/room/${to.room}`);
  }, [ready, onboarded, tapped]);
  return null;
}
