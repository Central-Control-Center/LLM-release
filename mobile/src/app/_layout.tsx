import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppProvider } from '../lib/app';
import { stackScreenOptions } from '../ui/nav';

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AppProvider>
        <StatusBar style="light" />
        <Stack screenOptions={stackScreenOptions}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="onboarding" options={{ headerShown: false, gestureEnabled: false }} />
          <Stack.Screen name="connect-ai" options={{ presentation: 'modal' }} />
          <Stack.Screen name="new-room" options={{ presentation: 'modal' }} />
          <Stack.Screen name="sync-login" options={{ presentation: 'modal' }} />
          <Stack.Screen name="mac-pair" options={{ presentation: 'modal' }} />
          <Stack.Screen name="approval/[id]" options={{ presentation: 'modal' }} />
        </Stack>
      </AppProvider>
    </SafeAreaProvider>
  );
}
